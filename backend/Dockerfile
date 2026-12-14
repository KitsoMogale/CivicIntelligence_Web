FROM node:22-bookworm-slim AS spatial-engine
WORKDIR /engine
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY --from=spatial-engine /usr/local/bin/node /usr/local/bin/node
COPY --from=spatial-engine /engine/node_modules /app/node_modules
COPY package.json /app/package.json
COPY lib /app/lib
COPY scripts/intelligence-worker.mjs /app/scripts/intelligence-worker.mjs
COPY backend/requirements.txt backend/requirements.lock.txt /app/backend/
RUN pip install --no-cache-dir -r backend/requirements.lock.txt
COPY backend /app/backend
COPY data /app/data
COPY public/data /app/public/data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=8s --start-period=15s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/ready',timeout=5)"
RUN useradd --system --uid 10001 --home-dir /app civic
USER 10001
CMD ["uvicorn","backend.main:app","--host","0.0.0.0","--port","8000"]
