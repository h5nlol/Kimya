"""PubChem PUG-REST / PUG-View lookups (kind = experimental): XLogP3, experimental logP, aqueous solubility.

Only used when the structure is already in PubChem. A failed lookup is a warning, never an error.
"""
from __future__ import annotations

import re
import statistics

import httpx

from ..citations import cite

BASE = "https://pubchem.ncbi.nlm.nih.gov/rest"
TIMEOUT = httpx.Timeout(8.0, connect=5.0)
HEADERS = {"User-Agent": "kimya-server/0.1 (education; https://github.com/hsnlol)"}

_NUM = r"[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?"
_SOL_UNITS_TO_MG_L = {"mg/l": 1.0, "ug/ml": 1.0, "g/l": 1000.0, "mg/ml": 1000.0, "g/100ml": 10000.0}
_SOL_RE = re.compile(rf"({_NUM})\s*(mg/l|ug/ml|g/l|mg/ml|g/100\s?ml)\b", re.I)


def parse_logp(strings: list[str]) -> list[float]:
    """First number in each experimental-logP string; implausible values are dropped."""
    out = []
    for s in strings:
        m = re.search(_NUM, s.replace(",", "."))
        if m:
            x = float(m.group(0))
            if -8 <= x <= 15:
                out.append(x)
    return out


def parse_solubility_mg_l(strings: list[str]) -> list[float]:
    """Water solubility in mg/L from PubChem strings such as 'In water, 21 mg/l @ 25 C'.
    Lines that name another solvent (alcohol, ether...) before water are ignored."""
    out = []
    for s in strings:
        low = s.lower()
        if "water" not in low and not re.match(rf"\s*{_NUM}\s*(mg|ug|g)/", low):
            continue
        # another solvent first -> not water solubility
        w = low.find("water")
        if re.search(r"\b(ethanol|alcohol|ether|chloroform|acetone|dmso|benzene|oil|methanol|organic)\b", low[: w if w >= 0 else 0]):
            continue
        m = _SOL_RE.search(s)
        if m:
            val = float(m.group(1)) * _SOL_UNITS_TO_MG_L[re.sub(r"\s", "", m.group(2).lower())]
            if val > 0:
                out.append(val)
    return out


def _info_strings(record: dict) -> list[str]:
    """All text/number values under a PUG-View section, as strings."""
    out: list[str] = []

    def walk(sec: dict) -> None:
        for info in sec.get("Information", []):
            val = info.get("Value", {})
            for sw in val.get("StringWithMarkup", []):
                if sw.get("String"):
                    out.append(sw["String"])
            if "Number" in val:
                unit = val.get("Unit", "")
                for n in val["Number"]:
                    out.append(f"{n} {unit}".strip())
        for sub in sec.get("Section", []):
            walk(sub)

    walk(record)
    return out


def _source(url: str, ref: str, tool: str = "PubChem") -> dict:
    citation, doi = cite(ref)
    return {"tool": tool, "version": "PUG-REST", "citation": citation, "doi": doi, "url": url}


def lookup(canonical_smiles: str, client: httpx.Client | None = None) -> tuple[list[dict], list[str]]:
    """Returns (rows, warnings). Rows have kind='experimental' (XLogP3 is a PubChem-deposited calculation, labelled so)."""
    own = client is None
    c = client or httpx.Client(timeout=TIMEOUT, headers=HEADERS)
    rows: list[dict] = []
    warnings: list[str] = []
    try:
        r = c.post(f"{BASE}/pug/compound/smiles/cids/JSON", data={"smiles": canonical_smiles})
        if r.status_code == 404:
            return [], ["Not found in PubChem: no XLogP3 / experimental values."]
        r.raise_for_status()
        cids = [x for x in r.json().get("IdentifierList", {}).get("CID", []) if x]
        if not cids:
            return [], ["Not found in PubChem: no XLogP3 / experimental values."]
        cid = cids[0]
        page = f"https://pubchem.ncbi.nlm.nih.gov/compound/{cid}"

        r = c.get(f"{BASE}/pug/compound/cid/{cid}/property/XLogP/JSON")
        if r.status_code == 200:
            props = r.json().get("PropertyTable", {}).get("Properties", [{}])[0]
            if props.get("XLogP") is not None:
                rows.append({
                    "group": "Lipophilicity", "key": "pubchem_xlogp3", "label": "XLogP3 (PubChem)",
                    "value": float(props["XLogP"]), "unit": None, "kind": "experimental",
                    "note": f"PubChem CID {cid}. A calculated value deposited by PubChem (XLOGP3), not a measurement. The most accurate logP here: typical error +-0.5 log units on approved drugs (+-1.3 above MW 500), "
                            "but the method was fitted on PhysProp-type data, so new structures can do worse.",
                    "source": _source(page, "xlogp3"),
                })

        for heading, key, label, parser, unit, group in (
            ("LogP", "pubchem_exp_logp", "Experimental logP", parse_logp, None, "Lipophilicity"),
            ("Solubility", "pubchem_exp_solubility", "Experimental water solubility", parse_solubility_mg_l, "mg/L", "Absorption"),
        ):
            try:
                r = c.get(f"{BASE}/pug_view/data/compound/{cid}/JSON", params={"heading": heading})
                if r.status_code != 200:
                    continue
                vals = parser(_info_strings(r.json().get("Record", {})))
            except (httpx.HTTPError, ValueError):
                warnings.append(f"PubChem {heading} lookup failed.")
                continue
            if vals:
                med = statistics.median(vals)
                span = f"{min(vals):g} to {max(vals):g}" if len(vals) > 1 else f"{vals[0]:g}"
                rows.append({
                    "group": group, "key": key, "label": label,
                    "value": round(med, 3), "unit": unit, "kind": "experimental",
                    "note": f"Median of {len(vals)} value(s) reported in PubChem ({span}); see the compound page for sources and conditions.",
                    "source": _source(f"{page}#section=Experimental-Properties", "pubchem"),
                })
    except httpx.HTTPError as e:
        warnings.append(f"PubChem lookup failed ({type(e).__name__}); XLogP3 and experimental values are missing.")
    finally:
        if own:
            c.close()
    return rows, warnings
