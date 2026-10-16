import type { SVGProps } from 'react';

// Custom chemistry glyphs drawn in Lucide style (24x24, 2px round stroke) because Lucide has no stereo-bond icons.
export type StereoIconProps = { size?: number } & Omit<SVGProps<SVGSVGElement>, 'width' | 'height'>;

function Svg({ size = 24, children, ...rest }: StereoIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      {children}
    </svg>
  );
}

/** Solid wedge: narrow tip bottom-left, wide end top-right. */
export function UpStereo(props: StereoIconProps) {
  return <Svg {...props}><polygon points="4 20 14 3 21 10" fill="currentColor" /></Svg>;
}

// Hash strokes perpendicular to the bottom-left -> top-right diagonal, widening along it.
const HASHES = [0.12, 0.33, 0.54, 0.75, 0.96].map((f) => {
  const cx = 4 + 13.5 * f, cy = 20 - 13.5 * f, w = (0.4 + 4.2 * f) * 0.7071;
  return `M${(cx - w).toFixed(2)} ${(cy - w).toFixed(2)}L${(cx + w).toFixed(2)} ${(cy + w).toFixed(2)}`;
}).join('');

/** Hashed wedge: parallel strokes widening along the same diagonal. */
export function DownStereo(props: StereoIconProps) {
  return <Svg {...props}><path d={HASHES} /></Svg>;
}

/** Draw Chains: 4-segment zigzag with 120deg bond angles, running along the same diagonal. */
export function ChainIcon(props: StereoIconProps) {
  return <Svg {...props}><path d="M3.4 20.6L10.2 18.8L12 12L18.8 10.2L20.6 3.4" /></Svg>;
}

/** Wavy line along the same diagonal. */
export function UndefinedStereo(props: StereoIconProps) {
  return <Svg {...props}><path transform="rotate(-45 12 12)" d="M3 12q2.25-3.5 4.5 0t4.5 0t4.5 0t4.5 0" /></Svg>;
}
