// Raw Three.js 3D viewer: ball-and-stick / spacefill, orbit controls, atom picking, render on demand. No react-three-fiber, no 3Dmol.
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ColorScheme, Mol3D, View3DMode } from '../types';
import { atomColor3D } from '../chem/colors';
import { useSettings } from '../settings';

export type Viewer3DHandle = { toPNG: () => Promise<Blob> }; // Copy 3D Picture
export type Viewer3DProps = {
  mol: Mol3D;
  mode: View3DMode;
  selected: number[];                 // Doc atom ids to highlight
  onPick: (id: number | null) => void; // click/tap an atom (null = empty space)
  handleRef?: (h: Viewer3DHandle | null) => void;
  scheme?: ColorScheme;               // default: the View › Atom Colors setting
  overrides?: Map<number, string>;    // per-atom colour overrides, by Doc atom id (they win over the scheme)
};

const VDW: Record<string, number> = { C: 1.7, H: 1.2, N: 1.55, O: 1.52, S: 1.8, P: 1.8, F: 1.47, Cl: 1.75, Br: 1.85, I: 1.98 };
const vdw = (el: string) => VDW[el] ?? 1.8;
const BALL_R = 0.3, BOND_R = 0.09;
const Y = new THREE.Vector3(0, 1, 0);
const LS = Math.PI; // three.js lights are physical (diffuse = I/pi): scale so the stated intensities read as 'colour as specified'
const FILL = 0.88; // molecule's projected extent fills ~88% of the viewport (each axis, so portrait phones use the full width)
const MIN_R = 1.15; // closest the camera may get: this x the bounding radius (never inside the molecule)
const MAX_FIT = 2; // farthest the camera may get: this x the fitted distance (molecule stays ~40% of the view)

/** Rotation taking the best-fit plane to the screen: smallest-variance axis -> +z (toward camera), middle -> +y, largest -> +x. */
function planeRotation(P: THREE.Vector3[]): THREE.Quaternion {
  const q = new THREE.Quaternion();
  if (P.length < 3) return q;
  const c = new THREE.Vector3();
  P.forEach((p) => c.add(p));
  c.divideScalar(P.length);
  const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i][j] += d[i] * d[j];
  }
  // Jacobi eigen-decomposition of the symmetric 3x3 covariance; v columns = eigenvectors
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-12) break;
    for (const [p, r] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][r]) < 1e-14) continue;
      const th = (a[r][r] - a[p][p]) / (2 * a[p][r]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const co = 1 / Math.sqrt(t * t + 1), si = t * co;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][r]; a[k][p] = co * x - si * y; a[k][r] = si * x + co * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[r][k]; a[p][k] = co * x - si * y; a[r][k] = si * x + co * y; }
      for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][r]; v[k][p] = co * x - si * y; v[k][r] = si * x + co * y; }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]); // largest variance first
  const e = order.map((i) => new THREE.Vector3(v[0][i], v[1][i], v[2][i]).normalize());
  e[2].crossVectors(e[0], e[1]).normalize(); // right-handed
  return q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(e[0], e[1], e[2]).transpose());
}

const cssVar = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const isDarkTheme = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

type Api = { setContent: (mol: Mol3D, mode: View3DMode, selected: number[]) => void; toPNG: () => Promise<Blob> };

export function Viewer3D({ mol, mode, selected, onPick, handleRef, scheme: schemeProp, overrides }: Viewer3DProps) {
  const { settings } = useSettings();
  const scheme = schemeProp ?? settings.atomColors;
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const latest = useRef({ mol, mode, selected, onPick, scheme, overrides });
  latest.current = { mol, mode, selected, onPick, scheme, overrides };

  // one-time setup: renderer, camera, lights, controls, observers
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
    scene.add(camera);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x71717a, 0.5 * LS);
    scene.add(hemi);
    // key + fill ride on the camera, so the lit side stays consistent while orbiting
    const key = new THREE.DirectionalLight(0xffffff, 1.1 * LS);
    key.position.set(4, 6, 5);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4 * LS);
    fillLight.position.set(-4, -2, 3);
    for (const l of [key, fillLight]) { l.target.position.set(0, 0, -1); camera.add(l, l.target); }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.screenSpacePanning = true;

    // --- render on demand: loop runs only while the camera is moving / damping out ---
    let raf = 0, dragging = false, dirty = true;
    // clip planes follow the camera distance, so the molecule is neither cut at the front (zoom in) nor lost behind `far` (zoom out)
    let radius = 3;
    const syncClip = () => {
      const dist = camera.position.distanceTo(controls.target);
      const near = Math.max(0.02, (dist - radius) * 0.5), far = dist + radius * 3;
      if (near !== camera.near || far !== camera.far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); }
    };
    const render = () => { syncClip(); renderer.render(scene, camera); };
    const loop = () => {
      raf = 0;
      const moved = controls.update();
      if (moved || dirty) { dirty = false; render(); }
      if ((moved || dragging) && !raf) raf = requestAnimationFrame(loop);
    };
    const kick = () => { dirty = true; if (!raf) raf = requestAnimationFrame(loop); };
    controls.addEventListener('start', () => { dragging = true; kick(); });
    controls.addEventListener('end', () => { dragging = false; kick(); });
    controls.addEventListener('change', kick);

    // --- scene content ---
    let content: THREE.Group | null = null;
    let atomOfInstance: number[] = [];
    let spheres: THREE.InstancedMesh | null = null;
    let current: Mol3D | null = null;
    let fitD = 10, curMode: View3DMode = 'ballStick', centre = new THREE.Vector3(), plane = new THREE.Quaternion();
    let world: { p: THREE.Vector3; r: number }[] = []; // atom spheres about the view centre, in view axes (plane applied)
    const sphereGeo = new THREE.SphereGeometry(1, 28, 18);
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, false);
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xc2410c, side: THREE.BackSide });
    const atomMat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });

    const disposeContent = () => {
      if (!content) return;
      scene.remove(content);
      content.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
      content = null; spheres = null;
    };

    // bounding sphere about the centroid -> camera distance. 'reset' = new molecule (look down the plane normal);
    // otherwise keep the view direction and either refit (resize) or rescale the current zoom (mode change).
    // 'reset' = new molecule: look down the plane normal, fit exactly. Otherwise (resize / mode change) keep the view direction
    // and the user's zoom relative to the fit. The fit uses the projected extent in the camera frame, not the bounding sphere.
    const fit = (how: 'reset' | 'keep') => {
      radius = Math.max(1.5, ...world.map((w) => w.p.length() + w.r));
      const q = how === 'reset' ? new THREE.Quaternion() : camera.quaternion;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q), back = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      let hx = 0, hy = 0, hz = 0;
      for (const { p, r } of world) { hx = Math.max(hx, Math.abs(p.dot(right)) + r); hy = Math.max(hy, Math.abs(p.dot(up)) + r); hz = Math.max(hz, p.dot(back) + r); }
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), tanH = tanV * camera.aspect;
      const d = Math.max(hx / (FILL * tanH), hy / (FILL * tanV), radius * MIN_R * 1.2) + hz;
      const dir = how === 'reset' ? new THREE.Vector3(0, 0, 1) : camera.position.clone().sub(controls.target);
      if (dir.lengthSq() < 1e-9) dir.set(0, 0, 1);
      const minD = radius * MIN_R, maxD = Math.max(d * MAX_FIT, minD * 2);
      const dist = how === 'reset' ? d : THREE.MathUtils.clamp(dir.length() * (d / fitD), minD, maxD);
      dir.normalize();
      fitD = d;
      controls.minDistance = minD;
      controls.maxDistance = maxD;
      controls.target.set(0, 0, 0);
      camera.position.copy(dir.multiplyScalar(dist));
      controls.update();
      syncClip();
    };

    const setContent = (m: Mol3D, mode: View3DMode, selected: number[]) => {
      disposeContent();
      const dark = isDarkTheme();
      const { scheme: sch, overrides: ov } = latest.current;
      const colorOf = (a: { el: string; id: number | null }) => new THREE.Color(atomColor3D(sch, a.el, a.id !== null ? ov?.get(a.id) : undefined, dark));
      shellMat.color.set(cssVar('--accent', '#c2410c'));
      hemi.groundColor.set(dark ? '#18181b' : '#71717a');
      renderer.setClearColor(new THREE.Color(cssVar('--canvas-bg', dark ? '#121214' : '#ffffff')));

      const g = new THREE.Group();
      const n = m.atoms.length;
      if (current !== m) { // new molecule: centroid + best-fit plane orientation
        const raw = m.atoms.map((a) => new THREE.Vector3(a.x, a.y, a.z));
        const c0 = raw.reduce((c, p) => c.add(p), new THREE.Vector3()).divideScalar(Math.max(1, raw.length));
        plane = planeRotation(raw);
        // orbit about the middle of the bounding box in the view frame (not the centroid), so the molecule sits centred on screen
        const inv = plane.clone().invert(), lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
        raw.forEach((p) => { const v = p.clone().sub(c0).applyQuaternion(plane); lo.min(v); hi.max(v); });
        centre = c0.add(lo.add(hi).multiplyScalar(0.5).applyQuaternion(inv));
      }
      const P = m.atoms.map((a) => new THREE.Vector3(a.x, a.y, a.z).sub(centre));
      const rad = m.atoms.map((a) => (mode === 'spacefill' ? vdw(a.el) : BALL_R * (vdw(a.el) / 1.7)));
      const col = m.atoms.map(colorOf);
      atomOfInstance = m.atoms.map((_, i) => i);
      world = P.map((p, i) => ({ p: p.clone().applyQuaternion(plane), r: rad[i] }));

      const tmp = new THREE.Object3D();
      spheres = new THREE.InstancedMesh(sphereGeo, atomMat, n);
      for (let i = 0; i < n; i++) {
        tmp.position.copy(P[i]); tmp.scale.setScalar(rad[i]); tmp.rotation.set(0, 0, 0); tmp.updateMatrix();
        spheres.setMatrixAt(i, tmp.matrix); spheres.setColorAt(i, col[i]);
      }
      g.add(spheres);

      // accent outline: slightly larger back-face shell (no emissive/glow)
      const sel = new Set(selected);
      const hl = m.atoms.map((a, i) => (a.id !== null && sel.has(a.id) ? i : -1)).filter((i) => i >= 0);
      if (hl.length) {
        const shells = new THREE.InstancedMesh(sphereGeo, shellMat, hl.length);
        hl.forEach((i, k) => {
          tmp.position.copy(P[i]); tmp.scale.setScalar(rad[i] + 0.08); tmp.updateMatrix();
          shells.setMatrixAt(k, tmp.matrix);
        });
        g.add(shells);
      }

      if (mode === 'ballStick') {
        const adj: number[][] = m.atoms.map(() => []);
        m.bonds.forEach((b) => { adj[b.a].push(b.b); adj[b.b].push(b.a); });
        const halves: { p: THREE.Vector3; q: THREE.Vector3; r: number; c: THREE.Color }[] = [];
        for (const b of m.bonds) {
          const A = P[b.a], B = P[b.b];
          const dir = B.clone().sub(A);
          const len = dir.length();
          if (len < 1e-6) continue;
          dir.divideScalar(len);
          // in-plane perpendicular: plane of a neighbour of either end, else any perpendicular
          let side = new THREE.Vector3();
          if (b.order > 1) {
            const refs = [...adj[b.a].filter((k) => k !== b.b).map((k) => P[k].clone().sub(A)), ...adj[b.b].filter((k) => k !== b.a).map((k) => P[k].clone().sub(B))];
            for (const ref of refs) {
              const nrm = new THREE.Vector3().crossVectors(dir, ref);
              if (nrm.lengthSq() > 1e-3) { side = nrm.cross(dir).normalize(); break; }
            }
            if (side.lengthSq() === 0) side = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) < 0.9 ? Y : new THREE.Vector3(1, 0, 0)).normalize();
          }
          const sp = b.order === 3 ? 0.2 : 0.16, r = b.order === 1 ? BOND_R : b.order === 2 ? BOND_R * 0.62 : BOND_R * 0.55;
          const offs = b.order === 1 ? [0] : b.order === 2 ? [-sp / 2, sp / 2] : [-sp, 0, sp];
          const mid = A.clone().add(B).multiplyScalar(0.5);
          for (const o of offs) {
            const sh = side.clone().multiplyScalar(o);
            const a2 = A.clone().add(sh), b2 = B.clone().add(sh), m2 = mid.clone().add(sh);
            halves.push({ p: a2, q: m2, r, c: col[b.a] }, { p: m2, q: b2, r, c: col[b.b] });
          }
        }
        const cyl = new THREE.InstancedMesh(cylGeo, atomMat, Math.max(1, halves.length));
        cyl.count = halves.length;
        const q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), mat = new THREE.Matrix4();
        halves.forEach((h, k) => {
          v.copy(h.q).sub(h.p);
          const l = v.length();
          q.setFromUnitVectors(Y, v.divideScalar(l));
          mat.compose(h.p.clone().add(h.q).multiplyScalar(0.5), q, s.set(h.r, l, h.r));
          cyl.setMatrixAt(k, mat); cyl.setColorAt(k, h.c);
        });
        g.add(cyl);
      }

      g.quaternion.copy(plane);
      scene.add(g);
      content = g;
      if (current !== m) { current = m; curMode = mode; fit('reset'); }
      else if (curMode !== mode) { curMode = mode; fit('keep'); }
      kick();
    };

    // --- resize ---
    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (current) fit('keep');
      kick();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // --- picking: only when the pointer barely moved (so orbit drags don't pick) ---
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let down: { x: number; y: number } | null = null, multi = false;
    const pointers = new Set<number>();
    const dom = renderer.domElement;
    const onDown = (e: PointerEvent) => {
      pointers.add(e.pointerId);
      if (pointers.size > 1) multi = true;
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      const d = down;
      if (pointers.size === 0) { const wasMulti = multi; multi = false; down = null; if (wasMulti) return; } else return;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 6 || !spheres || !current) return;
      const r = dom.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(spheres, false)[0];
      if (!hit || hit.instanceId === undefined) return latest.current.onPick(null);
      let i = atomOfInstance[hit.instanceId];
      const m = current;
      if (m.atoms[i].el === 'H') { // pick the heavy neighbour
        const b = m.bonds.find((b) => b.a === i || b.b === i);
        i = b ? (b.a === i ? b.b : b.a) : i;
      }
      latest.current.onPick(m.atoms[i].id);
    };
    const onCancel = (e: PointerEvent) => { pointers.delete(e.pointerId); if (!pointers.size) { multi = false; down = null; } };
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('pointercancel', onCancel);

    // --- theme: re-read CSS vars + palette when data-theme / OS scheme changes ---
    const rethemed = () => { const l = latest.current; setContent(l.mol, l.mode, l.selected); };
    const mo = new MutationObserver(rethemed);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', rethemed);

    api.current = {
      setContent,
      toPNG: () => new Promise<Blob>((resolve, reject) => {
        render();
        dom.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't copy the 3D picture"))), 'image/png');
      }),
    };
    setContent(latest.current.mol, latest.current.mode, latest.current.selected);

    return () => {
      api.current = null;
      cancelAnimationFrame(raf);
      mo.disconnect(); mq.removeEventListener('change', rethemed); ro.disconnect();
      dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointerup', onUp); dom.removeEventListener('pointercancel', onCancel);
      controls.dispose();
      disposeContent();
      sphereGeo.dispose(); cylGeo.dispose(); shellMat.dispose(); atomMat.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      dom.remove();
    };
  }, []);

  // content changes (new molecule re-fits the camera; mode/selection keep the current view)
  const selKey = selected.join(",");
  const ovKey = overrides ? [...overrides].join(";") : "";
  useEffect(() => { api.current?.setContent(latest.current.mol, latest.current.mode, latest.current.selected); }, [mol, mode, selKey, scheme, ovKey]);

  useEffect(() => {
    handleRef?.({ toPNG: () => api.current?.toPNG() ?? Promise.reject(new Error('Viewer not ready')) });
    return () => handleRef?.(null);
  }, [handleRef]);

  return <div ref={host} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden', touchAction: 'none' }} />;
}
