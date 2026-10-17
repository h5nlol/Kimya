import { X } from 'lucide-react';
import type { RadarAxis } from '../types';
import { R_HI, R_LO } from '../chem/adme/formulas';

const W = 280, H = 236, CX = W / 2, CY = 120, R = 92;
const pt = (i: number, r: number) => {
  const a = ((-90 + 60 * i) * Math.PI) / 180;
  return [CX + R * r * Math.cos(a), CY + R * r * Math.sin(a)] as const;
};
const poly = (rs: number[]) => rs.map((r, i) => pt(i, r).map((v) => v.toFixed(1)).join(',')).join(' ');
const hex = (r: number) => poly(Array(6).fill(r));
const ring = (r: number) => `M${hex(r).replace(/ /g, 'L')}Z`;

/** SwissADME-style bioavailability radar (Daina 2017): the optimal zone is the neutral ring, the molecule is the accent polygon. */
export function AdmeRadar({ axes }: { axes: RadarAxis[] }) {
  const labelPos = (i: number) => {
    const [x, y] = pt(i, 1.14);
    return { x, y: y + 4, anchor: Math.abs(x - CX) < 6 ? 'middle' : x < CX ? 'end' : 'start' } as const;
  };
  const off = axes.filter((a) => !a.ok).map((a) => a.id);
  return (
    <div className="radar">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
        aria-label={`Bioavailability radar. ${off.length ? `Outside the optimal zone: ${off.join(', ')}.` : 'Every axis is inside the optimal zone.'}`}>
        <path d={`${ring(R_HI)}${ring(R_LO)}`} fillRule="evenodd" fill="var(--surface-2)" stroke="var(--border)" strokeWidth={1} />
        <polygon points={hex(1)} fill="none" stroke="var(--border)" strokeWidth={1} strokeDasharray="3 3" />
        {axes.map((_, i) => <line key={i} x1={CX} y1={CY} x2={pt(i, 1)[0]} y2={pt(i, 1)[1]} stroke="var(--border)" strokeWidth={1} opacity={0.7} />)}
        <polygon points={poly(axes.map((a) => a.r))} fill="var(--accent)" fillOpacity={0.16} stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />
        {axes.map((a, i) => <circle key={a.id} cx={pt(i, a.r)[0]} cy={pt(i, a.r)[1]} r={2.5} fill="var(--accent)" />)}
        {axes.map((a, i) => {
          const l = labelPos(i);
          return <text key={a.id} x={l.x} y={l.y} textAnchor={l.anchor} fontSize={11} fontWeight={a.ok ? 400 : 600} fill={a.ok ? 'var(--text-2)' : 'var(--danger)'}>{a.id}</text>;
        })}
      </svg>
      <dl className="radar-key">
        {axes.map((a) => (
          <div key={a.id} className={a.ok ? undefined : 'bad'}>
            <dt>{a.id}</dt>
            <dd className="num"><span className="v">{a.text}{!a.ok && <X size={12} aria-label="outside the optimal zone" />}</span><span className="radar-zone">{a.zone}</span></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
