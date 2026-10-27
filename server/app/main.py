"""Kimya analysis server. Contract: SPEC.md section B1 (server part)."""
from __future__ import annotations

import hashlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Callable, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from . import __version__
from .adme import admet, chem, service as adme_service
from .auth import key_matches
from .config import LOCAL_ORIGINS, VERCEL_ORIGIN_REGEX, Settings
from .db import Store, cache_key
from .dock import jobs as jobs_mod
from .smell import service as smell_service
from .dock.isolated import JobFailed, run_isolated
from .dock.box import validate_box
from .dock.engines import EngineError
from .dock.ligand import LigandError
from .dock.pipeline import count_atoms
from .dock.rcsb import PDB_ID, FetchError
from .dock.receptor import ReceptorError
from .ratelimit import RateLimiter, client_ip
from .versions import all_tools, autogrid_version, gnina_version, python_tools

log = logging.getLogger("kimya")

jobs_mod.register_user_errors(ReceptorError, LigandError, EngineError, FetchError, chem.InputError, JobFailed)


# ---- request models ------------------------------------------------------------------------------
class AdmeRequest(BaseModel):
    smiles: str


class SmellRequest(BaseModel):
    smiles: str


class ReceptorIn(BaseModel):
    pdb_id: str | None = None
    pdb_text: str | None = Field(default=None, max_length=3_000_000)

    @model_validator(mode="after")
    def exactly_one(self):
        if bool(self.pdb_id) == bool(self.pdb_text):
            raise ValueError("give exactly one of receptor.pdb_id or receptor.pdb_text")
        return self


class BoxIn(BaseModel):
    center: list[float] = Field(min_length=3, max_length=3)
    size: list[float] = Field(min_length=3, max_length=3)


class DockRequest(BaseModel):
    receptor: ReceptorIn
    ligand_smiles: str
    box: BoxIn | None = None
    cocrystal_ligand: str | None = Field(default=None, max_length=5)
    seed: int = Field(default=42, ge=0, le=2**31 - 1)
    exhaustiveness: int = Field(default=8, ge=1, le=32)
    # "auto" = GNINA when it is installed (AutoDock4Zn instead where the box holds zinc), else Vina. See server/README.md.
    engine: Literal["auto", "vina", "gnina"] = "auto"


# ---- helpers -------------------------------------------------------------------------------------
def dock_versions(settings: Settings) -> dict[str, str]:
    t = python_tools()
    v = {k: t.get(k, "") for k in ("rdkit", "dimorphite_dl", "meeko", "vina", "plip", "pdbfixer", "openmm")}
    v["gnina"] = gnina_version(settings.gnina) or ""
    v["autogrid4"] = autogrid_version(settings.autogrid) or ""
    v["schema"] = "3"   # 3: zinc sites go to GNINA, no Meeko step for GNINA, residue trimming of huge entries; 2: cofactors kept, CNN pose score ranking
    return v


def default_availability(settings: Settings) -> dict[str, bool]:
    return {"vina": "vina" in python_tools(), "gnina": gnina_version(settings.gnina) is not None}


def create_app(
    settings: Settings | None = None,
    *,
    store: Store | None = None,
    runner: jobs_mod.Runner | None = None,
    availability: Callable[[], dict[str, bool]] | None = None,
    warm: Callable[[], None] | None = None,
    adme_compute: Callable[..., dict] | None = None,
    smell_compute: Callable[..., dict] | None = None,
) -> FastAPI:
    settings = settings or Settings()
    store = store or Store(settings.db_path)
    adme_limit = RateLimiter(settings.adme_per_min, 60.0)
    dock_limit = RateLimiter(settings.dock_per_hour, 3600.0)
    smell_limit = RateLimiter(settings.smell_per_min, 60.0)
    smell_dir = settings.smell_dir or smell_service.DEFAULT_DIR
    avail = availability or (lambda: default_availability(settings))
    compute = adme_compute or adme_service.compute

    def real_runner(req: dict, job_dir: Path, progress: Callable[[str], None]) -> dict:
        return run_isolated(req, job_dir, progress)  # own process: a native crash or OOM cannot take the server down

    manager = jobs_mod.JobManager(store, runner or real_runner, settings.work_dir, settings.workers)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Blocks until the ADMET models are in memory, so the first student request is not a 30 s one.
        if settings.warm_admet:
            (warm or admet.load)()
        if settings.warm_smell and smell_compute is None:
            try:
                smell_service.load(smell_dir)
            except (OSError, ValueError) as e:  # no weights on this server: /smell answers 503, everything else works
                log.warning("smell models not loaded: %s", e)
        manager.start()
        yield
        manager.stop()

    app = FastAPI(title="Kimya analysis server", version=__version__, lifespan=lifespan)

    # Registered before CORS so that CORS is the outer layer (preflight and error responses still carry CORS headers).
    @app.middleware("http")
    async def require_key(request: Request, call_next):
        open_route = request.method == "GET" and request.url.path == "/health"
        if settings.api_key and not open_route and not key_matches(request, settings.api_key):
            return JSONResponse({"detail": "Missing or wrong X-Kimya-Key header."}, status_code=401)
        return await call_next(request)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[*LOCAL_ORIGINS, *settings.origins],
        allow_origin_regex=VERCEL_ORIGIN_REGEX,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )
    app.state.manager, app.state.store, app.state.settings = manager, store, settings

    def ip(request: Request) -> str:
        # X-Kimya-Client-Ip is only trusted when the caller proved it is our proxy (the key matched).
        trusted = key_matches(request, settings.api_key)
        return client_ip(request, settings.proxy_hops, settings.client_ip_header if trusted else "")

    @app.get("/")
    def root():
        return {"name": "Kimya analysis server", "version": __version__, "endpoints": ["/health", "/adme", "/smell", "/dock", "/dock/{id}", "/docs"]}

    @app.get("/health")
    def health():
        return {"version": __version__, "tools": all_tools(settings.gnina, settings.autogrid)}

    @app.post("/adme")
    def post_adme(body: AdmeRequest, request: Request):
        adme_limit.enforce(ip(request), "ADME requests")
        try:
            return compute(body.smiles, store, max_smiles=settings.max_smiles, use_pubchem=settings.pubchem)
        except chem.InputError as e:
            raise HTTPException(422, str(e)) from e

    @app.post("/smell")
    def post_smell(body: SmellRequest, request: Request):
        smell_limit.enforce(ip(request), "smell requests")
        try:
            if smell_compute:
                return smell_compute(body.smiles, store, max_smiles=settings.max_smiles)
            try:
                models = smell_service.load(smell_dir)
            except (OSError, ValueError) as e:
                raise HTTPException(503, "The smell model is not installed on this server.") from e
            return smell_service.compute(body.smiles, store, max_smiles=settings.max_smiles, models=models)
        except chem.InputError as e:
            raise HTTPException(422, str(e)) from e

    @app.post("/dock")
    def post_dock(body: DockRequest, request: Request):
        # --- validate everything cheap up front: the user gets a 4xx now instead of an error job later
        try:
            _, canonical = chem.parse_smiles(body.ligand_smiles, settings.max_smiles)
            box = validate_box(body.box.model_dump()) if body.box else None
        except (chem.InputError, ValueError) as e:
            raise HTTPException(422, str(e)) from e
        rec = body.receptor
        if rec.pdb_id and not PDB_ID.match(rec.pdb_id.strip()):
            raise HTTPException(422, f"'{rec.pdb_id}' is not a valid PDB id (4 characters, e.g. 1HSG).")
        if rec.pdb_text:
            n = count_atoms(rec.pdb_text)
            if n == 0:
                raise HTTPException(422, "receptor.pdb_text has no ATOM/HETATM records.")
            if n > settings.max_receptor_atoms:
                raise HTTPException(422, f"Receptor has {n} atoms; the limit is {settings.max_receptor_atoms}.")
        have = avail()
        if body.engine == "auto":
            if not (have.get("vina") or have.get("gnina")):
                raise HTTPException(503, "No docking engine is available on this server.")
        elif not have.get(body.engine):
            name = {"vina": "AutoDock Vina", "gnina": "GNINA"}[body.engine]
            raise HTTPException(503, f"{name} is not available on this server.")

        receptor_id = (
            {"pdb_id": rec.pdb_id.strip().upper()} if rec.pdb_id
            else {"pdb_sha256": hashlib.sha256(rec.pdb_text.encode()).hexdigest()}
        )
        inputs = {
            "receptor": receptor_id, "ligand": canonical, "box": box,
            "cocrystal": (body.cocrystal_ligand or "").upper() or None,
            "seed": body.seed, "exhaustiveness": body.exhaustiveness, "engine": body.engine,
        }
        key = cache_key("dock", inputs, dock_versions(settings))

        existing = manager.find_existing(key)  # identical job: instant, and free of the rate limit
        if existing:
            return existing
        dock_limit.enforce(ip(request), "docking jobs")

        job_req = {
            "receptor": {k: v for k, v in rec.model_dump().items() if v},
            "ligand_smiles": body.ligand_smiles.strip(),
            "box": box,
            "cocrystal_ligand": body.cocrystal_ligand,
            "seed": body.seed, "exhaustiveness": body.exhaustiveness, "engine": body.engine,
        }
        job = manager.submit(job_req, key)
        return {k: job[k] for k in ("job_id", "status", "position") if k in job}

    @app.get("/dock/{job_id}")
    def get_dock(job_id: str):
        job = manager.get(job_id)
        if job is None:
            raise HTTPException(404, "Unknown job id (the server may have been reset). Submit the job again.")
        return {k: v for k, v in job.items() if k != "job_id"}

    return app
