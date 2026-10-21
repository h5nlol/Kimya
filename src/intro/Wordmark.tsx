// The KIMYA wordmark (public/kimya.svg), inline so it takes the theme ink and can draw itself on.
// Paths run left to right: K, I, M, Y, A. pathLength=1 lets CSS draw every outline with one dasharray.
const LETTERS = [
  'M175.646 140.571H187.354V0H324L363 47V222.571H245.903V234.286H363V410H187.354V222.571H175.646V410H39L0 363V0H175.646V140.571Z',
  'M550 363L511 410H376V47L415 0H550V363Z',
  'M1116 47V410H938.872V117.143H927.063V410H749.937V117.143H738.128V410H600L561 363V0H1077L1116 47Z',
  'M1304.1 175.714H1315.9V0H1493V363L1454 410H1127V363.143H1310V351.429H1127V47L1166 0H1304.1V175.714Z',
  'M1869 47V410H1693.35V234.286H1681.65V410H1545L1506 363V0H1830L1869 47ZM1681.53 117.144L1681.65 128.857V175.714H1693.35V117.143L1681.53 117.144Z',
];

/** `draw`: play the trim-path draw-on (outline, then fill). Off = final state at once (reduced motion is also handled in CSS). */
export function Wordmark({ draw }: { draw: boolean }) {
  return (
    <svg className={'wordmark' + (draw ? ' wm-draw' : '')} viewBox="0 0 1869 410" role="img" aria-label="Kimya">
      {LETTERS.map((d, i) => <path key={i} d={d} pathLength={1} style={{ ['--i' as string]: i }} />)}
    </svg>
  );
}

/** The K mark (public/K logo.svg) in the theme ink. */
export function KMark({ size = 20 }: { size?: number }) {
  return (
    <svg className="kmark" viewBox="0 0 363 410" height={size} width={Math.round(size * 363 / 410)} aria-hidden>
      <path d={LETTERS[0]} />
    </svg>
  );
}
