"""Fetch a structure from RCSB (PDB format, else mmCIF converted with gemmi)."""
from __future__ import annotations

import re

import httpx

PDB_ID = re.compile(r"^[0-9][A-Za-z0-9]{3}$")
HEADERS = {"User-Agent": "kimya-server/0.1 (education)"}


class FetchError(RuntimeError):
    pass


def fetch_pdb_text(pdb_id: str, client: httpx.Client | None = None) -> str:
    pid = pdb_id.strip().upper()
    if not PDB_ID.match(pid):
        raise FetchError(f"'{pdb_id}' is not a valid PDB id (4 characters, e.g. 1HSG).")
    own = client is None
    c = client or httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0), headers=HEADERS, follow_redirects=True)
    try:
        r = c.get(f"https://files.rcsb.org/download/{pid}.pdb")
        if r.status_code == 200:
            return r.text
        if r.status_code != 404:
            raise FetchError(f"RCSB answered HTTP {r.status_code} for {pid}.")
        # Large entries only exist as mmCIF.
        r = c.get(f"https://files.rcsb.org/download/{pid}.cif")
        if r.status_code == 404:
            raise FetchError(f"PDB entry {pid} does not exist.")
        if r.status_code != 200:
            raise FetchError(f"RCSB answered HTTP {r.status_code} for {pid}.cif.")
        return cif_to_pdb(r.text)
    except httpx.HTTPError as e:
        raise FetchError(f"Could not reach RCSB ({type(e).__name__}).") from e
    finally:
        if own:
            c.close()


def cif_to_pdb(cif_text: str) -> str:
    import gemmi

    st = gemmi.make_structure_from_block(gemmi.cif.read_string(cif_text).sole_block())
    st.setup_entities()
    return st.make_pdb_string()
