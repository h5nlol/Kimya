import { useEffect, useRef, useState } from 'react';
import { BBB, EGG_X, EGG_Y, HIA } from '../chem/adme';
import type { Ellipse } from '../chem/adme';

const M = { l: 32, r: 14, t: 8, b: 30 };
const XT = [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200];
const YT = [-4, -2, 0, 2, 4, 6, 8];
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/** BOILED-Egg plot (Daina & Zoete 2016): x = TPSA, y = WLOGP. White = GI absorption, yolk = brain penetration. */
export function BoiledEgg({ tpsa, wlogp }: { tpsa: number; wlogp: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(256);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const set = () => { if (el.clientWidth > 0) setW(el.clientWidth); };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const h = Math.round(w * 0.62);
  const pw = w - M.l - M.r, ph = h - M.t - M.b;
  const px = (x: number) => M.l + ((x - EGG_X[0]) / (EGG_X[1] - EGG_X[0])) * pw;
  const py = (y: number) => M.t + ((EGG_Y[1] - y) / (EGG_Y[1] - EGG_Y[0])) * ph;
  const outline = (e: Ellipse) => {
    const c = Math.cos(e.theta), s = Math.sin(e.theta);
    const pts = Array.from({ length: 120 }, (_, i) => {
      const t = (i / 120) * 2 * Math.PI;
      const u = e.a * Math.cos(t), v = e.b * Math.sin(t);
      return `${px(e.cx + u * c - v * s).toFixed(1)},${py(e.cy + u * s + v * c).toFixed(1)}`;
    });
    return `M${pts.join('L')}Z`;
  };
  const off = tpsa < EGG_X[0] || tpsa > EGG_X[1] || wlogp < EGG_Y[0] || wlogp > EGG_Y[1];

  return (
    <div ref={box} className="egg">
      <svg width={w} height={h} role="img" aria-label={`BOILED-Egg plot: TPSA ${tpsa.toFixed(1)}, WLOGP ${wlogp.toFixed(2)}${off ? ' (outside the plotted range)' : ''}`}>
        <defs><clipPath id="egg-clip"><rect x={M.l} y={M.t} width={pw} height={ph} /></clipPath></defs>
        <rect x={M.l} y={M.t} width={pw} height={ph} fill="var(--surface-2)" />
        <g clipPath="url(#egg-clip)">
          {XT.map((x) => <line key={x} x1={px(x)} x2={px(x)} y1={M.t} y2={M.t + ph} stroke="var(--border)" strokeWidth={1} opacity={0.5} />)}
          {YT.map((y) => <line key={y} x1={M.l} x2={M.l + pw} y1={py(y)} y2={py(y)} stroke="var(--border)" strokeWidth={1} opacity={0.5} />)}
          <path d={outline(HIA)} fill="var(--surface)" stroke="var(--border)" strokeWidth={1} />
          <path d={outline(BBB)} fill="var(--egg-yolk)" />
        </g>
        <rect x={M.l} y={M.t} width={pw} height={ph} fill="none" stroke="var(--border)" strokeWidth={1} />
        {XT.filter((_, i) => i % 2 === 0 || w > 300).map((x) => (
          <text key={x} x={px(x)} y={M.t + ph + 13} textAnchor="middle" fontSize={11} fill="var(--text-2)">{x}</text>
        ))}
        {YT.map((y) => <text key={y} x={M.l - 5} y={py(y) + 4} textAnchor="end" fontSize={11} fill="var(--text-2)">{y}</text>)}
        <text x={M.l + pw / 2} y={h - 3} textAnchor="middle" fontSize={11} fill="var(--text-2)">TPSA (Å²)</text>
        <text transform={`translate(9 ${M.t + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--text-2)">WLOGP</text>
        <circle cx={px(clamp(tpsa, EGG_X))} cy={py(clamp(wlogp, EGG_Y))} r={5} fill="var(--canvas-bg)" />
        <circle cx={px(clamp(tpsa, EGG_X))} cy={py(clamp(wlogp, EGG_Y))} r={4} fill="var(--text)" />
      </svg>
    </div>
  );
}
