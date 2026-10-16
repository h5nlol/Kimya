// Export / import: molfile, SVG, PNG, structure files, browser download.
import * as React from 'react';
import type { ReactNode } from 'react';
import { PX_PER_UNIT } from '../types';
import type { Analysis, ColorScheme, Doc } from '../types';
import { getSettings } from '../settings';
import { DocView, fitViewBox } from '../sketcher/DocView';
import { analyze } from '../chem/analyze';
import { docToMolblock, molblockToDoc } from '../chem/molfile';
import { parseStructure } from '../chem/ops';
import { getRDKit, rdkitSync } from '../chem/rdkit';
import themeCss from '../theme.css?raw';

/** MDL V2000 molfile text (keeps the drawn 2D layout + wedges). */
export function toMolfile(doc: Doc, name = ''): string {
  const lines = docToMolblock(doc).split('\n');
  lines[0] = name.replace(/[\r\n]+/g, ' ').slice(0, 80);
  return lines.join('\n');
}

// Light-theme custom properties, read from the first :root block of theme.css so colours never drift.
const LIGHT = new Map([...(/:root\s*\{([^}]*)\}/.exec(themeCss)?.[1] ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
/** Replace every var(--x[, fallback]) with a literal, innermost first (handles nested fallbacks and var-valued tokens). */
function resolveVars(s: string): string {
  const re = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g;
  for (let prev = ''; prev !== s; ) { prev = s; s = s.replace(re, (_, k: string, fb?: string) => LIGHT.get(k) ?? fb?.trim() ?? '#000'); }
  return s;
}

// Tiny static SVG serializer. react-dom/server would add ~68 kB gzip to the main bundle; DocView only uses host SVG
// elements + useMemo, so function components are expanded with a one-hook dispatcher shim. Numbers in style/attrs are unitless.
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
const esc = (v: unknown) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Internals = { H: unknown };
const internals = (React as unknown as Record<string, Internals>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
function markup(n: ReactNode): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return esc(n).replace(/&quot;/g, '"');
  if (Array.isArray(n)) return n.map(markup).join('');
  const { type, props } = n as { type: unknown; props: Record<string, unknown> };
  if (typeof type === 'function') {
    const prev = internals.H;
    internals.H = { useMemo: (f: () => unknown) => f() };
    try { return markup((type as (p: unknown) => ReactNode)(props)); } finally { internals.H = prev; }
  }
  const { children, style, ...rest } = props;
  if (typeof type !== 'string') return markup(children as ReactNode); // Fragment
  const attrs = Object.entries(rest).filter(([, v]) => v != null && v !== false).map(([k, v]) => ` ${k === 'className' ? 'class' : k === 'viewBox' || k === 'dir' || k === 'preserveAspectRatio' ? k : kebab(k)}="${esc(v)}"`).join('');
  const css = Object.entries((style ?? {}) as Record<string, unknown>).filter(([, v]) => v != null).map(([k, v]) => `${kebab(k)}:${v}`).join(';');
  return `<${type}${attrs}${css ? ` style="${esc(css)}"` : ''}>${markup(children as ReactNode)}</${type}>`;
}

function svgWithSize(doc: Doc, scheme: ColorScheme = getSettings().atomColors): { svg: string; w: number; h: number } {
  const R = rdkitSync();
  let analysis: Analysis | undefined;
  if (R && doc.atoms.length) {
    const a = analyze(R, doc);
    analysis = { ...a, atoms: new Map([...a.atoms].map(([k, v]) => [k, { ...v, error: false }])) }; // no valence-error rings
  }
  const body = markup(React.createElement(DocView, { doc, scale: PX_PER_UNIT, analysis, scheme, colors: { bg: LIGHT.get('--canvas-bg') ?? '#ffffff', text: LIGHT.get('--text') ?? '#18181b' } }));
  const vb = fitViewBox(doc, PX_PER_UNIT);
  const [w, h] = vb.split(' ').slice(2).map((n) => Math.round(+n));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}" font-family="IBM Plex Sans, Arial, sans-serif"><g>${body}</g></svg>`;
  return { svg: resolveVars(svg), w, h };
}

/** Standalone SVG string with literal colours (no CSS vars), light theme, tight bounds + padding. `scheme` defaults to View › Atom Colors. */
export function toSVG(doc: Doc, scheme?: ColorScheme): string { return svgWithSize(doc, scheme).svg; }

/** PNG at 2x scale; background 'white' or 'transparent'. */
export async function toPNG(doc: Doc, bg: 'white' | 'transparent', scheme?: ColorScheme): Promise<Blob> {
  const { svg, w, h } = svgWithSize(doc, scheme);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("Couldn't render the image")); img.src = url; });
    const c = document.createElement('canvas');
    c.width = w * 2; c.height = h * 2;
    const g = c.getContext('2d')!;
    if (bg === 'white') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't create the PNG"))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Read a .mol / .sdf (first record) / .smi / .smiles / .txt file → Doc (2D coords), or throw a readable Error. */
export async function readStructureFile(file: File): Promise<Doc> {
  let doc: Doc | null = null;
  try {
    const text = await file.text();
    const R = await getRDKit();
    const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
    if (ext === 'mol' || ext === 'sdf' || /M {2}END/.test(text)) {
      const block = text.split(/\r?\n\$\$\$\$/)[0];
      const d = molblockToDoc(block);
      // no drawn layout (all coordinates zero) → let RDKit generate one
      if (d.atoms.length > 1 && d.atoms.every((a) => Math.abs(a.x) < 1e-9 && Math.abs(a.y) < 1e-9)) {
        const mol = R.get_mol(block, JSON.stringify({ removeHs: false }));
        try { mol?.set_new_coords(); doc = mol ? molblockToDoc(mol.get_molblock()) : null; } finally { mol?.delete(); }
      } else doc = d;
    } else {
      const line = text.split(/\r?\n/).find((l) => l.trim());
      doc = line ? parseStructure(line.trim().split(/\s+/)[0]) : null;
    }
  } catch { /* falls through to the readable error */ }
  if (!doc || !doc.atoms.length) throw new Error("Couldn't read this file as a structure");
  return doc;
}

const MAX_IMG_PX = 2048;
export const WARN_IMG_BYTES = 3 * 1024 * 1024;

export function isImageFile(file: File | Blob): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  const name = (file as File).name ?? '';
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(name);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Read width and height from a PNG data URL's IHDR chunk (works in Node tests without DOM Image decoding). */
function pngDimsFromDataUrl(dataUrl: string): { width: number; height: number } | null {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)/i.exec(dataUrl);
  if (!m) return null;
  try {
    const raw = atob(m[1].slice(0, 48));
    if (raw.length < 24 || raw.slice(1, 4) !== 'PNG') return null;
    const u32 = (o: number) => ((raw.charCodeAt(o) << 24) | (raw.charCodeAt(o + 1) << 16) | (raw.charCodeAt(o + 2) << 8) | raw.charCodeAt(o + 3)) >>> 0;
    const width = u32(16), height = u32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

/**
 * Read an image File/Blob or data: URL, rasterising SVG to PNG and downscaling to ≤2048 px on the long side.
 * Returns the data URL, pixel dimensions, model-unit dimensions (w, h), and an optional warning above 3 MB.
 */
export async function readImageFile(
  input: File | Blob | string,
  filename?: string,
): Promise<{ src: string; width: number; height: number; w: number; h: number; warn?: string; name?: string }> {
  let dataUrl: string;
  let rawBytes = 0;
  let name = filename;
  let isSvg = false;

  if (typeof input === 'string') {
    if (!/^data:image\//i.test(input.trim())) throw new Error("Couldn't read this image");
    dataUrl = input.trim();
    rawBytes = Math.floor(((dataUrl.split(',')[1]?.length ?? 0) * 3) / 4);
    isSvg = /^data:image\/svg\+xml/i.test(dataUrl);
  } else {
    rawBytes = input.size;
    name = name ?? (input instanceof File ? input.name : undefined);
    const ext = /\.([^.]+)$/.exec(name ?? '')?.[1].toLowerCase();
    isSvg = input.type.includes('svg') || ext === 'svg';
    const mime = input.type || (isSvg ? 'image/svg+xml' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png');
    const bytes = new Uint8Array(await input.arrayBuffer());
    dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
  }

  let src = dataUrl;
  const pngDim = !isSvg ? pngDimsFromDataUrl(dataUrl) : null;
  let width = pngDim?.width ?? 160;
  let height = pngDim?.height ?? 120;

  const needDecode = isSvg || !pngDim || Math.max(width, height) > MAX_IMG_PX;
  if (needDecode && typeof Image !== 'undefined' && typeof document !== 'undefined') {
    const decoded = await new Promise<{ nw: number; nh: number; img: HTMLImageElement } | null>((resolve) => {
      const img = new Image();
      const t = setTimeout(() => resolve(null), 2000);
      img.onload = () => { clearTimeout(t); resolve({ nw: img.naturalWidth || img.width || 160, nh: img.naturalHeight || img.height || 120, img }); };
      img.onerror = () => { clearTimeout(t); resolve(null); };
      img.src = dataUrl;
    });
    if (decoded) {
      const longSide = Math.max(decoded.nw, decoded.nh, 1);
      const scale = longSide > MAX_IMG_PX ? MAX_IMG_PX / longSide : 1;
      width = Math.max(1, Math.round(decoded.nw * scale));
      height = Math.max(1, Math.round(decoded.nh * scale));
      if (isSvg || scale < 1) {
        try {
          const c = document.createElement('canvas');
          c.width = width;
          c.height = height;
          const g = c.getContext('2d');
          if (g) {
            g.drawImage(decoded.img, 0, 0, width, height);
            // keep photos as JPEG: re-encoding a 2048 px photo as PNG would be several MB
            src = /^data:image\/jpe?g/i.test(dataUrl) ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png');
          }
        } catch { /* canvas unavailable in headless unit test */ }
      }
    }
  }

  // an SVG that could not be rasterised is refused: SVG data URLs could carry scripts into exports
  if (/^data:image\/svg/i.test(src)) throw new Error("Couldn't read this SVG");
  const w0 = width / PX_PER_UNIT, h0 = height / PX_PER_UNIT;
  const long0 = Math.max(w0, h0) || 3;
  // ponytail: clamp initial canvas size to [3, 9] model units (~80–240 px at zoom 1) so tiny icons and 2048 px photos both land at a usable size
  const k = long0 < 3 ? 3 / long0 : long0 > 9 ? 9 / long0 : 1;
  const w = +(w0 * k).toFixed(3);
  const h = +(h0 * k).toFixed(3);
  const finalBytes = Math.max(rawBytes, Math.floor(((src.split(',')[1]?.length ?? 0) * 3) / 4));
  const warn = finalBytes > WARN_IMG_BYTES ? 'Large image (>3 MB): saving to browser storage may be slow.' : undefined;
  return { src, width, height, w, h, ...(warn ? { warn } : {}), ...(name ? { name } : {}) };
}

/** Trigger a browser download. */
export function download(data: Blob | string, filename: string, mime = 'application/octet-stream'): void {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: mime }) : data);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
