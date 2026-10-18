"""Which HETATM components are the drug, which are noise. Port of src/protein/additives.ts (keep in sync)."""
from __future__ import annotations

WATERS = frozenset({"HOH", "DOD", "WAT", "H2O"})

# Metals kept in the receptor (Meeko ships residue templates for exactly these).
METALS = frozenset({"ZN", "MG", "FE", "MN", "CA", "CU"})

ADDITIVES = frozenset({
    # water
    "HOH", "DOD", "WAT", "H2O",
    # ions
    "NA", "K", "CL", "BR", "IOD", "MG", "CA", "ZN", "MN", "CD", "NI", "CU", "FE", "CO", "SR", "CS", "RB", "LI", "F",
    "NH4", "NO3", "SO4", "PO4", "SCN", "AZI", "CO3", "BCT",
    # polyols, PEGs, organic solvents / precipitants
    "GOL", "EDO", "PEG", "PGE", "PG4", "1PE", "P6G", "PG0", "2PE", "MPD", "DMS", "IPA", "BU3", "ETF",
    # organic acids and buffers
    "ACT", "ACY", "FMT", "CIT", "FLC", "TLA", "TAR", "MLI", "SUC", "TRS", "EPE", "MES", "BME", "IMD", "CAC", "BTB", "MOH", "EOH",
    # reducing agents, detergents
    "DTT", "DTD", "TCE", "BOG", "LDA", "DDQ", "OCT", "SDS",
    # glycans
    "NAG", "NDG", "MAN", "BMA", "FUC", "GAL", "GLC", "SIA", "XYP",
})

COFACTORS = frozenset({
    "HEM", "HEC", "HEA", "HEB", "FAD", "FMN", "NAD", "NAI", "NAP", "NDP", "ATP", "ADP", "AMP", "ANP", "GTP", "GDP", "GNP", "SAM", "SAH",
    "COA", "PLP", "TPP", "SF4", "FES", "CLA", "BCL", "PQQ", "B12", "F43", "MGD", "CHL",
})


def is_additive(comp: str) -> bool:
    return comp.upper() in ADDITIVES


def is_cofactor(comp: str) -> bool:
    return comp.upper() in COFACTORS
