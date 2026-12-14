# Arcadia audit and improvement plan

Written 2026-12-14 against commit `6870dfc` (Arcadia) and `271fc4e` (Westerndle). Everything under "What exists" and every
finding marked **read** comes from reading the code. Findings marked **unverified** are inferences I have not exercised.

## Status (updated 2026-12-14)

| Step | State |
|---|---|
| 1. Hardening (H1, H2, H3, H6, M3, M4) | **Done**: security headers, 64 KB body limit, rate limits on sign-in, codes, runs, scores and launches, client address counted from the right of `X-Forwarded-For`, "sign out everywhere", the guest cookie retired at sign-in, ruff and eslint in CI, an e2e runner (`make e2e`) and an e2e CI job. |
| 2. Roles and safety (H4, H5) | **Done**: roles from `ARCADIA_ADMIN_EMAILS`, suspensions, audit log, blocking, reporting, score invalidation, admin area (`/admin`), account export and deletion. Migration `0002` only adds tables and columns. |
| 3. Catalog and store (M6) | **Done**: richer manifests, `/api/catalog` (search, genre/feature/type/cadence filters, sorting, pagination, facets), `/api/store` (carousel, recently added, popular, trending, recommended, recently played, collections), game pages with similar games, favorites, library (continue playing, recent, favorites, history), admin game switches (hide, pin) with audit rows. Migration `0003` only adds. Popular and trending are counted from real plays; there is no leaderboard or achievement section on game pages yet (steps 4-5). |
| 4. Leaderboards (M5) | **Done**: per game, per period (today, week, month, all time), everyone or friends, ties share a rank, your own row when you're off the page; boards are declared in the manifest (best, total, average, plays, win rate, streak, best streak, average guesses). Guests, suspended players, invalidated scores and blocked pairs are excluded. A game's board uses verified scores; browser games show an "unverified" note. |
| 5. XP and achievements | **Done**: XP and levels are derived by the server from verified results only (idempotent, so invalidating a score takes its XP and achievements back and restoring gives them back). Achievements are global plus per game (manifest). Guests earn nothing until they sign in, then it all counts. Migration `0004`. |
| 6. Social | **Done**: server-generated notifications (no free-text messaging anywhere), one-day friend challenges on verified games settled by verified scores, a friends' activity feed with a "show my activity" switch, blocks and unfriending cancel open challenges. Migration `0005`. |
| 7. Integration API v1 and SDK | **Done**: one-time launch code, exchange to a session, one result per session (replay harmless, different result 409), per-game request budget, partner-key rotation (`_NEXT`), `sdk/arcadia_partner.py`, `docs/INTEGRATION_API.md`. The old partner call is unchanged (Westerndle still uses it). Migration `0006`. Closes M1 for partners that migrate and M2. |
| 8. Polish | **Done**: loading placeholders and retryable errors on every main page, a responsive check at 360, 768 and 1280 px (it found and fixed a sideways scroll on Friends), the new e2e checks in CI, and a daily housekeeping pass for idle guests (M9). |

Still open: Westerndle's own security headers and rate limits (M7, a different repository I left alone), backups and a
tested restore (M8), and moving Westerndle itself onto the v1 session flow (M1 stays open for as long as it uses the old
call, whose token sits in a URL). The `/api/client-ip` check (H3) has to be done once on the live site (see `docs/DEPLOY.md`).
What was and was not tested is listed in the README under "What has and hasn't been verified".

## 1. What exists

| Area | Arcadia (hub) | Westerndle (game) |
|---|---|---|
| Backend | FastAPI, SQLAlchemy 2, psycopg 3, Alembic. ~1,500 lines in `backend/app/` | FastAPI, SQLAlchemy 2, `create_all` (no migrations) |
| Frontend | React 18, TypeScript, Vite, Tailwind 4, PWA | React, TypeScript, Vite, Tailwind |
| Database | PostgreSQL (Neon in production), SQLite for fast tests | PostgreSQL (Neon), SQLite for tests |
| Auth | Google ID-token sign-in only; hashed session cookie (30 days); guest accounts that upgrade or merge on sign-in; dev login (non-prod only) | Same design (Arcadia's came from it) |
| Hosting | Render (Docker, free) + Neon, `render.yaml`, `docs/DEPLOY.md` | Render + Neon |
| Games | Folder + `manifest.json` registry, three types: `verified` (hub runs it), `sandboxed` (iframe + SDK, unverified), `external` (own site, reports server to server) | Daily + photo + endless modes; daily reports to Arcadia when opened from it |
| Scores | One `scores` table, every game converted to 0-100; leagues sum best **verified** score per game per day | `scores` table, points 0-7 |
| Social | Leagues (join code), friends (code + request/accept/remove), today/week/all standings | None |
| Tests | 123 backend (SQLite and Postgres), 37 frontend, 4 browser e2e scripts | 140 backend, 31 frontend |
| CI | pytest on SQLite and Postgres, typecheck, vitest, build | Same shape |

Routes (all under `/api`): auth (`google`, `guest`, `dev`, `logout`, `config`, `me`), games (`games`, `info`, `play`, `act`,
arcade runs and scores, game files), partner (`launch`, `partner/{key}/score`), leagues, friends, profile (`scores`, `stats`).

### Already done well (keep)
- Scores a server did not compute are stored `verified=false` and excluded **in the SQL**, so no page can show them by accident.
- Sandboxed games run in `<iframe sandbox="allow-scripts">` with a CSP of `connect-src 'none'`; a game cannot reach the network.
- Unique constraints stop duplicate scores (`uq_one_score_per_play`) and duplicate games per day.
- "Not yours" and "does not exist" give the same 404 for leagues, so ids cannot be probed (`leagues.py`).
- Session tokens are stored hashed; cookies are `HttpOnly`, `SameSite=Lax`, `Secure` behind HTTPS; cross-site POSTs are refused (`check_origin`).
- Production refuses to start with a default secret, a missing database URL, dev login on, or Westerndle's database.
- Partner scores need a shared key (constant-time compare) and a signed, expiring, per-game token; range-checked; idempotent.
- Migrations are tested against Postgres; guests are rate limited and prunable.

## 2. Findings

Severity follows your scale. Complexity: S under half a day, M a day or two, L several days.

### CRITICAL
| # | Finding | Why it matters | Fix | Where | Cx |
|---|---|---|---|---|---|
| C1 | **The Neon connection string, with password, was pasted into chat** (operational, **read** from the conversation). | Anyone with it can read or change every account and score. | Reset the role password in Neon, update `ARCADIA_DATABASE_URL` in Render. Do the same for Westerndle's string if it was ever shared. | Neon + Render dashboards | S |

No exploitable code-level critical issue found in what exists today. That is partly because the hub has little surface: no passwords, no uploads, no admin.

### HIGH
| # | Finding | Why / what to change | Where | Cx |
|---|---|---|---|---|
| H1 | **No security headers on the app itself** (**read**: a CSP is set only for sandboxed game files). No CSP, `X-Content-Type-Options`, `frame-ancestors`/`X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS. | Clickjacking and weaker XSS containment. Add one middleware; CSP allowing the Google sign-in script and `frame-src 'self'` for game iframes. | `main.py` | S |
| H2 | **Rate limiting covers guest creation only** (**read**: `RateLimiter` used once). `/auth/google`, `/leagues/join` and `/friends/request` (6-character codes, ~31^6 combinations), arcade run creation and partner scoring are unlimited. | Code guessing and resource abuse. Generalise the limiter into a dependency, apply per route; limit by user id when signed in, IP otherwise. | `deps.py`, `auth.py`, `leagues.py`, `games.py`, `partners.py` | M |
| H3 | **The limiter's client IP may be spoofable** (**unverified**). The Docker command trusts forwarded headers from every address (`--forwarded-allow-ips='*'`), and the limiter reads `request.client.host`. If Render's proxy does not overwrite a client-sent `X-Forwarded-For`, anyone can pick their own "IP" and dodge the limit. | Test it on the live service; if spoofable, trust only the last proxy hop. The limiter is also per process, which is fine on one free instance. | `Dockerfile`, `auth.py:160` | S |
| H4 | **No roles, admin area, audit log, bans, blocking or reporting** (**read**: none in `db.py`/`deps.py`). | These are needed before any user-generated content or a public launch, and are the base for moderation, score invalidation and every admin feature you listed. | `users.role`, `users.banned_at`, `audit_log`, `reports`, `blocks` tables; `require_role()` dependency; admin routes. Admin identity from an `ARCADIA_ADMIN_EMAILS` list like Westerndle's. | M-L | 
| H5 | **No account deletion or data export.** | A privacy and portfolio requirement. Needs a tested cascade across scores, runs, sessions, friendships, leagues (ownership transfer). | `auth.py`, `db.py` | M |
| H6 | **No request size limit** (**read**: only the sandbox storage relay is capped at 256 KB). | Large bodies cost memory on a free instance. Add a body-size middleware and `max_length` on every string field. | `main.py`, models | S |

### MEDIUM
| # | Finding | Fix | Cx |
|---|---|---|---|
| M1 | **The launch token travels in a URL** (`?arcadia=`). Pasting that link to a friend lets their plays count as yours for up to 36 hours. | Shorten the lifetime and exchange it once: the game's server swaps the one-time code for a session binding, then the URL value is useless. | M |
| M2 | A partner key compromise lets whoever holds it post scores for any player with a valid token. Inherent to trusting a partner server. | Per-partner keys already; add key rotation, an audit row per partner submission and a per-game rate limit. | S |
| M3 | Sessions are a fixed 30 days: no rotation at sign-in, no "sign out of all devices", no session list. | Rotate on privilege change, add "sign out everywhere". | S |
| M4 | **No linting** in either repo (`ruff`, `eslint` absent) and the browser e2e scripts are not in CI. | Add `ruff` and `eslint`; run e2e in CI against a built app. | S-M |
| M5 | **Leaderboards exist only inside leagues.** No per-game board, no friends/weekly/monthly/seasonal boards, no pagination, no tie rules beyond rank, no score invalidation. | See plan phase 4. Index `(game_key, played_on, points)`. | L |
| M6 | **Catalog metadata is thin**: name, tagline, cover, type, cadence, score rule. No genre, tags, screenshots, developer, version, release date, features, featured flag. | Extend the manifest (backwards compatible) and add a catalog endpoint. | M |
| M7 | Westerndle has no rate limiting or security headers either, and runs `create_all` with no migrations. | Same middleware as H1/H2; adopt Alembic before its next schema change. | M |
| M8 | Backups rely on whatever Neon's plan provides (**unverified**: I have not checked your plan's retention). No restore test. | Check retention, schedule a `pg_dump` to storage you control, rehearse a restore. | S |
| M9 | Guests accumulate; `tools/prune_guests.py` exists but nothing runs it. | A scheduled task or a startup sweep. | S |

### LOW
- The e2e scripts need a hand-built server and a global Playwright; wrap them in one `make e2e` that starts and stops it.
- Page-level code splitting is absent; the main bundle is ~218 kB (68 kB gzipped), which is fine today but will grow with a store UI.
- Service worker caches the shell only; no offline game data (acceptable).
- Real Noise Floor build still not installed (placeholder shown).

### Not recommended, with reasons
- **Postgres row-level security.** The app connects as one database role and enforces access in code; RLS only helps when each user connects as their own role (or when you pass the user id into every session). It would add complexity and a second place for bugs for little gain here. The access checks plus tests for object-level authorization are the better investment.
- **Email and password accounts** (registration, verification, reset, MFA). Google sign-in already gives you verified email, no password storage, account recovery and MFA, all handled by a provider you trust. Building passwords means owning email delivery, reset flows, breach handling and enumeration defences. You asked to "use established providers rather than inventing"; I recommend keeping Google as the only sign-in and adding guest play as it is now. If you want a second provider (GitHub or Microsoft sign-in), that is a small addition. Tell me if you disagree.
- **Anti-cheat claims for browser games.** Sandboxed scores are client-reported and stay `verified=false`; that is the honest position and the design already enforces it.

## 3. Gaps against your spec

| Spec area | State |
|---|---|
| Store home (carousel, trending, recommended, collections) | **Done** (step 3). |
| Game pages (art, screenshots, stats, leaderboard, achievements, similar, favorite) | Done except leaderboard (step 4) and achievements (step 5). |
| Library (recent, favorites, history, continue) | **Done** (step 3). |
| Search and filters | **Done** (step 3), server-side. Today and Arcade keep their quick on-screen filter. |
| Admin dashboard | Missing (H4). |
| Accounts, profiles, privacy settings, deletion | Name and picture from Google; no username, banner, privacy or deletion. |
| Leaderboards by game, period, friends, group | Only league standings. |
| Achievements, XP, levels | Missing. |
| Friends, blocks, reports, activity, notifications | Friends and leagues exist; the rest is missing. |
| Groups, challenges, seasons | Leagues are close to groups; challenges and seasons missing. |
| Integration API and SDK | `external` partner flow and the sandbox SDK exist. A general session-based API (start, submit, achievements) does not. |
| Tests, CI | Strong on backend; no lint; e2e not in CI. |

## 4. Proposed order of work

Each step ends green (tests, typecheck, build) and is pushed before the next starts. Nothing here is a rewrite.

0. **You, now:** C1 (rotate the Neon password), then the partner-key steps from before.
1. **Hardening** (H1, H2, H3, H6, M3, M4): security headers, size limits, general rate limiter, session tightening, lint in CI.
2. **Roles and safety** (H4, H5): roles, bans, audit log, blocks, reports, account deletion, with authorization tests.
3. **Catalog and store** (M6): richer manifest, catalog endpoint with search/filter/sort, game detail page, favorites, library and recently played, store home.
4. **Leaderboards** (M5): per-game ranking rules declared in the manifest (Westerndle: win rate, streak, average guesses, derived from its stored results), periods, pagination, ties, invalidation, audit.
5. **XP and achievements**: manifest-defined, awarded only by server code reacting to verified results.
6. **Social**: group challenges, notifications, activity feed (leagues become groups).
7. **Integration API v1 and SDK**: server-minted game sessions, one-time submit with replay protection, documented verifiability per game.
8. **Polish**: skeletons, empty and error states, responsive pass, e2e in CI.

### Verifiability per game (for the docs)
| Game | Result | Why |
|---|---|---|
| Number Hunt (dummy) | Fully verifiable | Hub holds the secret and computes the score. |
| Westerndle | Partially verifiable | Westerndle's server counts guesses and reports; the player's identity comes from a signed token. Gap: a player can learn the answer elsewhere first. |
| Noise Floor | Client-reported | The browser runs the whole game; stays unverified and out of leagues. |

## 5. Decisions I need from you
1. Keep Google as the only sign-in (recommended), or add a second provider?
2. Start with steps 1 and 2 (hardening, roles and safety) before building the store UI? I recommend yes: the admin, moderation and rate-limit work is what the later features lean on.
3. Admin access: is "the Google emails listed in an `ARCADIA_ADMIN_EMAILS` variable" fine, as in Westerndle?
