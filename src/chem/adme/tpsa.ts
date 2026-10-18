import type { MainModule, Mol } from '../rdkit';
import { matches } from './mlogp';

/**
 * Polar S and P contributions of Ertl's TPSA (Ertl, Rohde, Selzer. J Med Chem 2000, 43, 3714), the values RDKit uses with
 * includeSandP=True and SwissADME reports. RDKit.js's get_descriptors() has no such option (it leaves S and P out), so
 * these are matched here by SMARTS (D = heavy-atom neighbours, H = total H) and added to its N/O-only value.
 */
const SP: [string, number][] = [
  ['[S;D1;H0;+0;$(S=*)]', 32.09], ['[S;D1;H1;+0]', 38.8],
  ['[S;D2;H0;+0;$(S(-*)-*)]', 25.3], ['[s;D2;H0;+0]', 28.24],
  ['[s;D3;H0;+0;$(s=*)]', 21.7], ['[S;D3;H0;+0;$(S(-*)(-*)=*)]', 19.21],
  ['[S;D4;H0;+0;$(S(-*)(-*)(=*)=*)]', 8.38],
  ['[P;D2;H0;+0;$(P(-*)=*)]', 34.14], ['[P;D3;H0;+0;$(P(-*)(-*)-*)]', 13.59],
  ['[P;D3;H1;+0;$(P(-*)(-*)=*)]', 23.47], ['[P;D4;H0;+0;$(P(-*)(-*)(-*)=*)]', 9.81],
];

/** TPSA including S and P: RDKit's descriptor value (N, O only) plus the S/P contributions. */
export const tpsaWithSP = (R: MainModule, mol: Mol, base: number): number =>
  base + SP.reduce((s, [q, c]) => s + c * matches(R, mol, q).length, 0);
