"""Build-time smoke test (run by the Dockerfile): every tool imports, OpenBabel has InChI (PLIP needs it), Vina loads."""
import importlib

for m in ("rdkit", "admet_ai", "dimorphite_dl", "meeko", "vina", "plip", "pdbfixer", "openmm", "gemmi", "fastapi"):
    print("import", m, flush=True)
    importlib.import_module(m)

from openbabel import openbabel as ob  # noqa: E402

# ponytail: SetOutFormat instead of pybel.outformats; iterating the format list aborts (swig::stop_iteration) in openbabel-wheel.
print("openbabel inchikey", flush=True)
assert ob.OBConversion().SetOutFormat("inchikey"), "OpenBabel build without InChI (PLIP would fail)"

from vina import Vina  # noqa: E402

print("vina", flush=True)
Vina(sf_name="vina", verbosity=0)
print("tool smoke test OK")
