# Kimya analysis server: one image for a Hugging Face Space (Docker SDK) and a university server.
# Build context = this folder (server/). Port 7860, non-root uid 1000 (both required by HF Spaces).
#
# Build args (HF Spaces passes Space "Variables" as build args):
#   INSTALL_GNINA=1   download the 2 GB GNINA 1.3 static binary (CNN rescoring engine). Set 0 for a smaller image.
#   GNINA_URL         override the download URL
#   AUTOGRID_VERSION  AutoGrid source release to compile (needs >= 4.2.7 for the AutoDock4Zn nbp_r_eps keyword)

# ---------------------------------------------------------------------------------------------
# Stage 1: AutoGrid4, compiled from the official ccsb-scripps/AutoGrid release (autotools build,
# exactly as its README: autoreconf -i; mkdir Linux64; ../configure; make). tcsh provides `csh`,
# which the build uses to turn AD4.1_bound.dat into a header.
FROM debian:bookworm-slim AS autogrid
ARG AUTOGRID_VERSION=4.2.9
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential autoconf automake libtool tcsh curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL "https://github.com/ccsb-scripps/AutoGrid/archive/refs/tags/v${AUTOGRID_VERSION}.tar.gz" | tar xz \
 && cd "AutoGrid-${AUTOGRID_VERSION}" \
 && autoreconf -i \
 && mkdir Linux64 && cd Linux64 \
 && ../configure \
 && make -j2 \
 && install -m 0755 autogrid4 /usr/local/bin/autogrid4 \
 && /usr/local/bin/autogrid4 --version | grep -i autogrid

# ---------------------------------------------------------------------------------------------
# Stage 2: the server
FROM python:3.11-slim-bookworm
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    TQDM_DISABLE=1

# libgomp1: OpenMP runtime for torch, AutoGrid and GNINA. curl: GNINA download + healthcheck.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 libexpat1 libx11-6 libxrender1 libxext6 libsm6 libice6 libfontconfig1 libfreetype6 libcairo2 curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# PLIP's metadata asks for the PyPI `openbabel` source package; the manylinux `openbabel-wheel` (InChI included, which
# PLIP needs) provides the same Python module, so PLIP is installed without its dependency pins.
# CPU-only torch first (the default PyPI wheel on Linux drags in ~3 GB of CUDA libraries).
COPY constraints.txt requirements.txt smoke_test.py /tmp/
RUN pip install "torch==2.14.1+cpu" --index-url https://download.pytorch.org/whl/cpu \
 && pip install -r /tmp/requirements.txt -c /tmp/constraints.txt \
 && pip install --no-deps plip==3.0.1 \
 && (find /usr/local/lib/python3.11/site-packages -name "*.so*" -exec ldd {} \; 2>/dev/null | grep "not found" | sort -u || true) \
 && python /tmp/smoke_test.py

COPY --from=autogrid /usr/local/bin/autogrid4 /usr/local/bin/autogrid4

ARG INSTALL_GNINA=1
ARG GNINA_URL=https://github.com/gnina/gnina/releases/download/v1.3.3/gnina.cuda12.8.static
# GNINA is optional. If the binary cannot run on this CPU-only image it is removed and the server simply reports
# "GNINA not available" (GET /health lists a tool only when it runs).
RUN if [ "$INSTALL_GNINA" = "1" ]; then \
      curl -fL --retry 3 -o /usr/local/bin/gnina "$GNINA_URL" && chmod +x /usr/local/bin/gnina \
      && { /usr/local/bin/gnina --version || { echo "WARNING: gnina does not run here, removing it"; rm -f /usr/local/bin/gnina; }; }; \
    fi

RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    KIMYA_DATA_DIR=/home/user/data
WORKDIR /home/user/app
COPY --chown=user app ./app
COPY --chown=user tests ./tests
COPY --chown=user pytest.ini ./

EXPOSE 7860
HEALTHCHECK --interval=60s --timeout=10s --start-period=180s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7860/health || exit 1
# One process: the job queue and the rate limiter live in memory. KIMYA_WORKERS sets docking concurrency.
CMD ["uvicorn", "app.wsgi:app", "--host", "0.0.0.0", "--port", "7860", "--workers", "1"]
