FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq-dev \
    gcc \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-app.txt .
RUN pip install --no-cache-dir -r requirements-app.txt

COPY . .

# The build the image was made from, such as main-1a2b3c4 (set by .github/workflows/image.yml).
# /api/health and the page footer show it, so you can tell which build is running.
ARG VERSION=dev
ENV BUILD_VERSION=$VERSION

RUN mkdir -p uploads logs && chmod +x scripts/docker-entrypoint.sh

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=4)"

CMD ["scripts/docker-entrypoint.sh"]
