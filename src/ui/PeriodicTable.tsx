import { Dialog } from './Dialog';
import { elColor } from './tools';

const SYMBOLS = (
  'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
  'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu ' +
  'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr ' +
  'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'
).split(' ');

/** Grid cell (row, col), both 1-based, for atomic number z (1..118). f-block sits in two rows below the table. */
function cell(z: number): [number, number] {
  if (z === 1) return [1, 1];
  if (z === 2) return [1, 18];
  if (z <= 4) return [2, z - 2];
  if (z <= 10) return [2, z + 8];
  if (z <= 12) return [3, z - 10];
  if (z <= 18) return [3, z];
  if (z <= 36) return [4, z - 18];
  if (z <= 54) return [5, z - 36];
  if (z <= 56) return [6, z - 54];
  if (z <= 71) return [9, z - 54]; // lanthanides La..Lu in cols 3..17
  if (z <= 86) return [6, z - 68];
  if (z <= 88) return [7, z - 86];
  if (z <= 103) return [10, z - 86]; // actinides Ac..Lr in cols 3..17
  return [7, z - 100];
}

export function PeriodicTable({ onPick, onClose, phone }: { onPick: (el: string) => void; onClose: () => void; phone?: boolean }) {
  return (
    <Dialog title="Periodic Table" onClose={onClose} phone={phone}>
      <div className="ptable" role="group" aria-label="Elements">
        {SYMBOLS.map((s, i) => {
          const [r, c] = cell(i + 1);
          return (
            <button
              key={s}
              type="button"
              className="el-btn"
              style={{ gridRow: r, gridColumn: c, color: elColor(s) }}
              aria-label={`${s}, atomic number ${i + 1}`}
              title={`${s} (${i + 1})`}
              onClick={() => onPick(s)}
            >
              {s}
            </button>
          );
        })}
        <div className="gap" style={{ gridRow: 8 }} />
      </div>
    </Dialog>
  );
}
