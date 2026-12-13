FROM python:3.11-slim

WORKDIR /app

# ffmpeg makes review proxies and thumbnails. Every Python package installs
# from a wheel, so no compiler or libpq headers are needed (#71).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-app.txt .
RUN pip install --no-cache-dir -r requirements-app.txt

# The app runs as this user; the entrypoint starts as root only to hand it the
# uploads volume, which older images wrote as root
RUN useradd --create-home --uid 1000 app

COPY --chown=app:app . .

# The build the image was made from, such as main-1a2b3c4 (set by .github/workflows/image.yml).
# /api/health and the page footer show it, so you can tell which build is running.
ARG VERSION=dev
ENV BUILD_VERSION=$VERSION

RUN mkdir -p uploads && chown app:app uploads && chmod +x scripts/docker-entrypoint.sh

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=4)"

CMD ["scripts/docker-entrypoint.sh"]
