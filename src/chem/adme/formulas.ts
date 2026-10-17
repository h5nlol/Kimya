// Published ADME formulas as pure functions (no RDKit). Sources and coefficients: research/adme-v2.md.
import type { RadarAxis, SolClass, Solubility } from '../../types';

/** ESOL, Delaney 2004: logS = 0.16 − 0.63 cLogP − 0.0062 MW + 0.066 RB − 0.74 AP (AP = aromatic heavy atoms / heavy atoms). */
export const esolLogS = (logp: number, mw: number, rotb: number, ap: number) => 0.16 - 0.63 * logp - 0.0062 * mw + 0.066 * rotb - 0.74 * ap;

/** Ali et al. 2012: logS = −1.0377 logP − 0.0210 TPSA + 0.4488. */
export const aliLogS = (logp: number, tpsa: number) => -1.0377 * logp - 0.021 * tpsa + 0.4488;

/** Potts & Guy 1992: log Kp (cm/s) = 0.71 log P − 0.0061 MW − 6.3. */
export const potts = (logp: number, mw: number) => 0.71 * logp - 0.0061 * mw - 6.3;

/** SwissADME classes: Insoluble < −10 < Poorly < −6 < Moderately < −4 < Soluble < −2 < Very < 0 < Highly. */
export function solClass(logS: number): SolClass {
  return logS < -10 ? 'Insoluble' : logS < -6 ? 'Poorly soluble' : logS < -4 ? 'Moderately soluble' : logS < -2 ? 'Soluble' : logS < 0 ? 'Very soluble' : 'Highly soluble';
}
/** log S (mol/L) → mol/L and mg/mL (= g/L) for a given molecular weight. */
export const solubility = (logS: number, mw: number): Solubility => ({ logS, mol: 10 ** logS, mgml: 10 ** logS * mw, cls: solClass(logS) });

/** Teague 1999 lead-likeness as SwissADME applies it: MW 250–350, logP ≤ 3.5, rotatable bonds ≤ 7. */
export function leadlike(mw: number, logp: number, rotb: number): { pass: boolean; violations: string[] } {
  const violations = [mw < 250 && 'MW<250', mw > 350 && 'MW>350', logp > 3.5 && 'logP>3.5', rotb > 7 && 'Rotors>7'].filter(Boolean) as string[];
  return { pass: violations.length === 0, violations };
}

/**
 * Abbott bioavailability score, Martin 2005 (decision tree as SwissADME reports it).
 * Rule-of-five pass → 0.55, unless the molecule is an anion: 0.85 (TPSA < 75), 0.56 (75–150), 0.11 (> 150).
 * Rule-of-five fail → 0.17, or 0.11 when TPSA > 150.
 */
export function bioavailabilityScore(ro5Pass: boolean, anion: boolean, tpsa: number): number {
  if (ro5Pass) return !anion ? 0.55 : tpsa < 75 ? 0.85 : tpsa <= 150 ? 0.56 : 0.11;
  return tpsa > 150 ? 0.11 : 0.17;
}

// --- Bioavailability radar (Daina 2017, Fig. 3). The optimal zone is drawn between radius R_LO and R_HI; values scale linearly. ---
export const R_LO = 0.3;
export const R_HI = 0.78;
type AxisSpec = { id: RadarAxis['id']; lo: number; hi: number; low: boolean; high: boolean; fmt: (v: number) => string; zone: string };
const f1 = (v: number) => (+v.toFixed(2)).toString().replace('-', '−');
const AXES: AxisSpec[] = [
  { id: 'LIPO', lo: -0.7, hi: 5, low: true, high: true, fmt: f1, zone: '−0.7 to 5.0' },
  { id: 'SIZE', lo: 150, hi: 500, low: true, high: true, fmt: (v) => v.toFixed(0), zone: '150 to 500' },
  { id: 'POLAR', lo: 20, hi: 130, low: true, high: true, fmt: (v) => v.toFixed(0), zone: '20 to 130' },
  { id: 'INSOLU', lo: 0, hi: 6, low: false, high: true, fmt: f1, zone: 'log S ≥ −6' },
  { id: 'INSATU', lo: 0.25, hi: 1, low: true, high: false, fmt: f1, zone: 'Fsp3 ≥ 0.25' },
  { id: 'FLEX', lo: 0, hi: 9, low: false, high: true, fmt: (v) => v.toFixed(0), zone: '≤ 9 bonds' },
];

/** The six radar axes for LIPO = logP, SIZE = MW, POLAR = TPSA, INSOLU = −log S (ESOL), INSATU = Fsp3, FLEX = rotatable bonds. */
export function radarAxes(v: { logp: number; mw: number; tpsa: number; esolLogS: number; fsp3: number; rotb: number }): RadarAxis[] {
  const vals = [v.logp, v.mw, v.tpsa, -v.esolLogS, v.fsp3, v.rotb];
  return AXES.map((a, i) => {
    const x = vals[i];
    const r = R_LO + ((x - a.lo) / (a.hi - a.lo)) * (R_HI - R_LO);
    const shown = a.id === 'INSOLU' ? v.esolLogS : x;
    return {
      id: a.id, value: shown, text: a.id === 'INSOLU' ? f1(shown) : a.fmt(x), zone: a.zone,
      ok: (!a.low || x >= a.lo) && (!a.high || x <= a.hi), r: Math.min(1, Math.max(0.02, r)),
    };
  });
}
