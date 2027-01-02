#!/usr/bin/env bash
# Start the app on a spare port, run every browser test against it, and stop it again.
# Needs: a built frontend (npm run build), a development database (see .env.example), Playwright for Node.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${E2E_PORT:-8123}"
PY="${PYBIN:-.venv/bin}"
export ARCADIA_STATIC="$PWD/frontend/dist"
# Noise Floor's real build is too big to keep in the repository, so the tests use a stand-in page with the same hooks.
GAMES="$(mktemp -d)"
cp -r games/. "$GAMES/"
(cd backend && "../$PY/python" -m tools.import_noise_floor ../e2e/fixtures/noise-floor-standin.html --out "$GAMES/noise-floor/index.html" >/dev/null)
sed -i 's/"minSeconds": 20/"minSeconds": 0/' "$GAMES/noise-floor/manifest.json"  # the stand-in finishes instantly
sed -i 's/"minSeconds": 60/"minSeconds": 0/' "$GAMES/breakline/manifest.json"  # the test skips most of the race
export ARCADIA_GAMES_DIR="$GAMES"
export PARTNER_KEY="e2e-partner-key-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
export ARCADIA_PARTNER_KEY_WESTERNDLE="$PARTNER_KEY"
export ARCADIA_ADMIN_EMAILS="boss@dev.local"  # the test sign-in as "Boss" is the administrator (the test sign-in only exists in development)
(cd backend && exec "../$PY/uvicorn" app.main:get_app --factory --port "$PORT" --log-level warning) &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$GAMES"' EXIT
for _ in $(seq 1 60); do curl -fs "http://localhost:$PORT/api/health" >/dev/null && break; sleep 0.5; done
curl -fs "http://localhost:$PORT/api/health" >/dev/null || { echo "app did not start"; exit 1; }
for t in ${E2E_ONLY:-flow guest pwa noise-floor clean-cut flux-bird breakline safety store social responsive motion}; do
  echo "== e2e/$t"
  node "e2e/$t.mjs" "http://localhost:$PORT"
done
if [ -z "${E2E_ONLY:-}" ]; then
  echo "== e2e/partner"
  "$PY/python" e2e/partner.py "http://localhost:$PORT"
fi
