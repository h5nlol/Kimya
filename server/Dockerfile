# Kimya analysis server: one image for a Hugging Face Space (Docker SDK) and a university server.
# Build context = this folder (server/). Port 7860, non-root uid 1000 (both required by HF Spaces).
#
# Build args (HF Spaces passes Space "Variables" as build args):
#   INSTALL_GNINA=1   GNINA 1.3.3 (2 GB binary) + the NVIDIA runtime libraries it needs (2 GB), for the CNN rescoring engine. Set 0 for a smaller image.
#   GNINA_URL         override the download URL (and GNINA_SHA256, the checksum; empty = not checked)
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
# Stage 2: GNINA 1.3.3 (official release binary, built with CUDA 12.8) and the NVIDIA runtime libraries it is linked against.
# The binary runs on a CPU-only host (--no_gpu) but its loader needs these shared libraries to exist (it has no libcuda
# dependency; the driver is only loaded when a GPU is used). They are NVIDIA's own wheels from PyPI, versions pinned.
# cuDNN's engine libraries (libcudnn_*.so, 1.2 GB) are dlopen()ed by libcudnn.so.9 only when a cuDNN call is made, which the CPU
# code path never does, so they are left out; the unused extras libcufftw, libcusolverMg and libnvblas likewise.
FROM python:3.11-slim-bookworm AS gnina
ARG INSTALL_GNINA=1
ARG GNINA_URL=https://github.com/gnina/gnina/releases/download/v1.3.3/gnina.cuda12.8.static
ARG GNINA_SHA256=3340c1f49cd3c7c84d8699182a1c6af13c7fa2a22448d1204640446106f72172
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/gnina/lib \
 && if [ "$INSTALL_GNINA" = "1" ]; then \
      curl -fL --retry 3 -o /opt/gnina/gnina "$GNINA_URL" \
      && { [ -z "$GNINA_SHA256" ] || echo "$GNINA_SHA256  /opt/gnina/gnina" | sha256sum -c -; } \
      && chmod +x /opt/gnina/gnina \
      && pip install --no-cache-dir --no-deps --target /tmp/nv \
           nvidia-cuda-runtime-cu12==12.9.79 nvidia-cudnn-cu12==9.27.0.42 nvidia-cublas-cu12==12.9.2.10 \
           nvidia-cusparse-cu12==12.5.10.65 nvidia-cufft-cu12==11.4.1.4 nvidia-cusolver-cu12==11.7.5.82 nvidia-nvjitlink-cu12==12.9.86 \
      && find /tmp/nv/nvidia -name "*.so*" -exec cp -a {} /opt/gnina/lib/ \; \
      && rm -f /opt/gnina/lib/libcudnn_*.so* /opt/gnina/lib/libcufftw* /opt/gnina/lib/libcusolverMg* /opt/gnina/lib/libnvblas* \
      && rm -rf /tmp/nv; \
    fi

# ---------------------------------------------------------------------------------------------
# Stage 3: the server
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

# GNINA (stage 2). INSTALL_GNINA=0 gives an image without it: GET /health then lists no gnina and engine "auto" means Vina.
# With INSTALL_GNINA=1 the build fails if the binary cannot start on this CPU-only image.
ARG INSTALL_GNINA=1
COPY --from=gnina /opt/gnina/ /opt/gnina/
RUN if [ "$INSTALL_GNINA" = "1" ]; then \
      echo /opt/gnina/lib > /etc/ld.so.conf.d/gnina.conf && ldconfig \
      && ln -s /opt/gnina/gnina /usr/local/bin/gnina \
      && gnina --version | head -3; \
    fi

RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    KIMYA_DATA_DIR=/home/user/data
WORKDIR /home/user/app
COPY --chown=user app ./app
# Smell (odor) model: 5 checkpoints + meta.json (~42 MB), loaded at start-up by app/smell/service.py
COPY --chown=user smell/models ./smell/models
# Recorded odor labels (Good Scents / Leffingwell, 4983 molecules, ~340 kB) shown next to the prediction
COPY --chown=user smell/recorded.json ./smell/recorded.json
COPY --chown=user tests ./tests
COPY --chown=user pytest.ini ./

EXPOSE 7860
HEALTHCHECK --interval=60s --timeout=10s --start-period=180s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7860/health || exit 1
# One process: the job queue and the rate limiter live in memory. KIMYA_WORKERS sets docking concurrency.
CMD ["uvicorn", "app.wsgi:app", "--host", "0.0.0.0", "--port", "7860", "--workers", "1"]
