"""Build-time smoke test (run by the Dockerfile): every tool imports, OpenBabel has InChI (PLIP needs it), Vina loads."""
import importlib

for m in ("rdkit", "admet_ai", "dimorphite_dl", "meeko", "vina", "plip", "pdbfixer", "openmm", "gemmi", "fastapi"):
    importlib.import_module(m)

from openbabel import pybel  # noqa: E402

assert "inchikey" in pybel.outformats, "OpenBabel build without InChI (PLIP would fail)"

from vina import Vina  # noqa: E402

Vina(sf_name="vina", verbosity=0)
print("tool smoke test OK")
