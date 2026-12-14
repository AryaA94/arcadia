# Arcadia, built the same way everywhere: a Node stage builds the website, a Python stage serves it with the API.
# Nothing in here is secret. The database address and keys come from environment variables at run time.

FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
RUN npm ci
COPY frontend frontend
COPY games games
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend backend
COPY games games
COPY sdk sdk
COPY --from=web /app/frontend/dist frontend/dist
RUN useradd --create-home --uid 10001 arcadia && chown -R arcadia /app
USER arcadia
WORKDIR /app/backend
ENV ARCADIA_ENV=prod
EXPOSE 8000
# Bring the database schema up to date (a no-op when it already is), then serve. PORT is set by the host.
# --proxy-headers: the host's load balancer terminates HTTPS, so https links and redirects come out right. This also
# makes uvicorn take the *first* X-Forwarded-For entry as the client, which a visitor can write, so the app never uses
# that for rate limits: security.client_ip counts ARCADIA_PROXY_HOPS entries from the right instead.
CMD ["sh", "-c", "python -m app.migrate && exec uvicorn app.main:get_app --factory --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
