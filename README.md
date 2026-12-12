# Noise Floor

A game hub. Five tabs (Today, Arcade, League, Friends, Profile), a side nav on desktop and tabs at the thumb on phones.
Games are folders: add one and it appears. Two kinds:

- **Verified**: the server runs the game and writes the score (Westerndle is the first real one).
- **Sandboxed**: a browser game in `<iframe sandbox="allow-scripts">` that reports a score through a tiny SDK.
  Its scores are always **unverified** and never count in leagues, friend totals or any verified total.

Every score is converted to 0-100 using the game's own rule in its manifest, and both numbers are stored.

Python (FastAPI, SQLAlchemy, PostgreSQL) for the backend, TypeScript (React, Tailwind) for the frontend.
Sign-in, the session cookie and the scores table design come from Westerndle.

## Run it locally

You need Python 3.12+, Node 22 and Docker (for the database).

```bash
make setup
```
```bash
make db
```
```bash
make api
```
```bash
make web
```

Open http://localhost:5173. The last two run in their own terminals.

**Signing in.** With no Google client id the page shows a **Sign in for testing** form (dev only; any name works,
and a second browser profile makes a second player). To use real Google sign-in, put `GOOGLE_CLIENT_ID` in `.env.local`
(see `.env.example`) and add `http://localhost:5173` and `http://localhost:8000` as authorized origins for that client.

**The database** is a separate Postgres, `noisefloor_dev` on port 5433. The API refuses to start against any
non-local host or a database name that doesn't end in `_dev`/`_test`, so Westerndle's database can't be written to by accident.

## A test run, step by step

1. **Today**: Number Hunt and Westerndle are listed. Sign in, play Number Hunt (the server says higher or lower),
   then Westerndle. Each finished game shows its 0-100 score marked verified, and Today adds them up.
2. **Arcade**: open Signal Lock, press Start, tap the target for ten seconds. The hub says
   "Saved ... Shown on your profile, not counted in leagues".
3. **League**: create one and copy the invite code. Your total is only the verified scores, not the Signal Lock one.
4. In a second browser profile (or a private window), sign in as someone else and join with the code.
5. **Friends**: trade friend codes; the other person accepts; you see each other's verified points for today.
6. **Profile**: the trace shows verified scores as a solid green line and unverified as dashed amber.

## Tests

```bash
make test
```

runs the API tests (SQLite, no database needed), the frontend tests and the typecheck. `make test-pg` runs the same API
tests on the Postgres test database. With the app built and running, `make build` then `make e2e` drives a real browser
through all of the above, including the sandbox, leagues and friends.

## Install it as an app (PWA)

The built site is installable: a web app manifest, icons, and a small service worker (`frontend/public/sw.js`).
In Chrome or Edge an Install button appears on the Profile page (and in the address bar); on iPhone Safari the same
card explains Share, then Add to Home Screen. The worker caches only the built `/assets` files and an offline page.
It never caches the API or game files, so scores and games are always live. It is registered in production builds only.
`node e2e/pwa.mjs` checks all of this in Chromium (needs `make build` and the API running). Installing needs a secure
origin: `localhost` works, a deployed site needs HTTPS.

## Layout

```
backend/app/        API: registry, scoring, auth, games, leagues, profile
backend/tools/      migrate_westerndle.py
backend/tests/      pytest
games/<key>/        one folder per game (manifest.json, cover, server.py + ui/ or index.html)
sdk/                noisefloor-sdk.js, for browser games
frontend/src/       shell, pages, sandbox bridge, score trace
e2e/flow.mjs        browser test of the whole flow
e2e/pwa.mjs         browser test of the installable-app pieces
docs/               ADDING_A_GAME.md, MIGRATION.md
```

## Known limits

- Verified games are daily and need an account. A game begun before midnight can't be finished after it (Westerndle's
  grace period isn't ported).
- Westerndle here is the daily mode only. Photo mode, endless mode and the map aren't ported.
- Tables are created on start with `create_all` and never altered. Before a real deployment, add Alembic migrations.
- League windows are today, this week (from Monday) and all time, in the hub's time zone (`NOISEFLOOR_TZ`, default America/Toronto).
- Nothing is deployed.
