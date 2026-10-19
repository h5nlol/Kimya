// Expected errors shown next to the lipophilicity and solubility values. Every number is a mean absolute error measured on held-out public data:
// bench/adme-targets/REPORT.md (section numbers below), data and protocol in bench/adme-targets/PROTOCOL.md. They describe the typical error of the
// method on a molecule like the test sets, not a guarantee for one molecule. Change a number only by rerunning scripts/bench-at-adme-analyze.py.

export type Expect = {
  /** Short text next to the value, e.g. "±0.7". */
  short: string;
  /** One or two sentences for the info popover. */
  detail: string;
};

const r1 = (x: number) => x.toFixed(1);
const make = (mae: number, q80: number, what: string): Expect => ({
  short: `±${r1(mae)}`,
  detail: `Typical error ±${r1(mae)} log units (mean absolute error); 4 in 5 predictions are within ±${r1(q80)}. Measured on ${what}.`,
});

type Tier = { mae: number; q80: number };
type Table = { small: Tier; large: Tier; charged?: Tier };

// REPORT section 3: 1464 approved drugs, experimental logP = median of the PubChem-listed values; small = MW < 500 (1302 drugs), large = MW >= 500 (162),
// charged = 37 drugs whose largest fragment carries a charge.
const LOGP: Record<'wlogp' | 'mlogp' | 'consensus', Table> = {
  consensus: { small: { mae: 0.69, q80: 1.05 }, large: { mae: 1.43, q80: 2.13 }, charged: { mae: 1.7, q80: 3.0 } },
  wlogp: { small: { mae: 0.74, q80: 1.1 }, large: { mae: 1.53, q80: 2.09 } },
  mlogp: { small: { mae: 0.81, q80: 1.29 }, large: { mae: 1.96, q80: 2.78 } },
};

// REPORT section 4: neutral compounds outside AqSolDB (672, OPERA water solubility and Solubility Challenge 2) for the neutral rows; the charged row is the
// 56 charged structures of the random AqSolDB sample.
const LOGS: Record<'esol' | 'ali', Table> = {
  esol: { small: { mae: 1.12, q80: 1.73 }, large: { mae: 1.68, q80: 2.92 }, charged: { mae: 2.65, q80: 4.61 } },
  ali: { small: { mae: 1.12, q80: 1.7 }, large: { mae: 1.84, q80: 3.26 }, charged: { mae: 3.84, q80: 6.62 } },
};

const pick = (t: Table, mw: number, charged: boolean) => (charged && t.charged ? t.charged : mw >= 500 ? t.large : t.small);

export function logpExpect(method: keyof typeof LOGP, mw: number, charged: boolean): Expect {
  const t = pick(LOGP[method], mw, charged);
  const what = charged && LOGP[method].charged
    ? '37 charged approved drugs (few: treat as a rough guide)'
    : mw >= 500 ? '162 approved drugs with MW 500 or more' : '1302 approved drugs with MW below 500';
  return make(t.mae, t.q80, `${what} with measured logP (bench report, section 3)`);
}

export function logsExpect(method: keyof typeof LOGS, mw: number, charged: boolean): Expect {
  const t = pick(LOGS[method], mw, charged);
  const what = charged ? '56 charged structures (salts and ions) from AqSolDB; this equation was made for neutral molecules'
    : mw >= 500 ? '54 neutral compounds with MW 500 or more that are not in AqSolDB' : '618 neutral compounds that are not in AqSolDB';
  return make(t.mae, t.q80, `${what} (bench report, section 4)`);
}
