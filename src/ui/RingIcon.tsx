import type { SVGProps } from 'react';

// Custom chemistry glyph in Lucide style (24x24 viewBox, 2px round stroke, currentColor) because Lucide has no ring icons.
export type RingIconProps = { size?: number; sides: number; aromatic?: boolean } & Omit<SVGProps<SVGSVGElement>, 'width' | 'height'>;

const R = 9.5;
function polygon(sides: number): string {
  // square sits flat (edges axis-aligned); every other ring has a vertex pointing up
  const start = sides === 4 ? -Math.PI * 0.75 : -Math.PI / 2;
  const r = sides === 4 ? R * 0.95 : R;
  return Array.from({ length: sides }, (_, i) => {
    const a = start + (i * 2 * Math.PI) / sides;
    return `${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
}

/** Regular polygon; aromatic rings get an inner circle (ChemSketch benzene icon). */
export function RingIcon({ size = 24, sides, aromatic, ...rest }: RingIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <polygon points={polygon(sides)} />
      {aromatic && <circle cx={12} cy={12} r={4} />}
    </svg>
  );
}
