# Integration API (v1)

How a game that runs on its own server (a manifest with `"type": "external"`) puts verified results on Arcadia's
leaderboards, XP and achievements. Games that run inside Arcadia (verified games run by `server.py`, and sandboxed
browser games using `sdk/arcadia-sdk.js`) don't need this; see `ADDING_A_GAME.md`.

The older call `POST /api/partner/{game}/score` (Westerndle uses it today) keeps working unchanged. New integrations
should use the flow below; it keeps the player's sign-in out of long-lived URLs and makes every result traceable to one launch.

## The flow

```
Player ── "Play" ──▶ Arcadia   POST /api/games/{game}/launch
                               ◀── https://yourgame.example/?arcadia=<legacy token>&arcadia_code=<one-time code>
Player opens that address ──▶ your server reads arcadia_code (and strips it from the address bar)
Your server ──▶ Arcadia   POST /api/v1/games/{game}/sessions                {"code": "..."}   → sessionId, day, player
...the player plays; your server counts the guesses, checks the answer, whatever your game does...
Your server ──▶ Arcadia   POST /api/v1/games/{game}/sessions/{id}/result    {"raw": 6, "details": {...}}   → points
```

Every call goes from your **server** to Arcadia with `Authorization: Bearer <partner key>`. The key and the results
never pass through the player's browser. Don't put the key in front-end code, a repository or a log.

## Endpoints

| Call | What it does | Refusals |
|---|---|---|
| `GET /api/v1/games/{game}` | Checks your key. Returns the game's name, cadence, score rule and Arcadia's `today`. | 401 bad key, 404 not a partner game |
| `POST /api/v1/games/{game}/sessions` `{code}` | Spends the one-time code. Returns `sessionId`, `day`, `expiresAt`, `player {id, name, isGuest}`. | 404 unknown code (or one for another game), 409 already used, 410 expired (30 min), 403 player suspended |
| `GET /api/v1/games/{game}/sessions/{id}` | `state`: `open`, `submitted` or `expired`; `points` once submitted. | 404 |
| `POST /api/v1/games/{game}/sessions/{id}/result` `{raw, details}` | Records the result as a **verified** score. | 400 `raw` outside the manifest's `score` range, 404 unknown session, 409 session already has a different result, 410 session expired (12 h after the exchange), 403 player suspended |

Rules worth knowing:

- **One code, one exchange.** Only a hash of the code is stored. A second exchange gets 409, so a code that leaks after
  use is worthless, and one that leaks before use still needs your partner key to redeem.
- **One result per session.** Sending the same `raw` and `details` again returns the same answer with `duplicate: true`
  (safe to retry after a timeout). Different values get 409 and change nothing.
- **One score per player per day** (partner games are daily). A second session on the same day returns the first score
  with `duplicate: true`. The day is the one the session was *started* in (Arcadia's time zone, `ARCADIA_TZ`).
- **Points.** Arcadia turns `raw` into 0-100 points using the `score` rule in your manifest. `details` (up to 4 KB) is kept for display only.
- **Rate limits.** Per address, and per game (`ARCADIA_PARTNER_RPM`, default 600 a minute); 429 answers carry `Retry-After`.
- **What you learn about a player:** a numeric id, their display name and whether they're a guest. Never an email.
- Scores arriving here earn XP and achievements, appear in leagues and leaderboards, and settle friend challenges exactly like any verified play.

## The Python client

`sdk/arcadia_partner.py` is a single file with no dependencies (standard library only, Python 3.9+). Copy it into your server.

```python
from arcadia_partner import ArcadiaPartner, ArcadiaError, code_from_url

arcadia = ArcadiaPartner("https://arcadia-r7vd.onrender.com", "westerndle", os.environ["ARCADIA_PARTNER_KEY"])
arcadia.ping()                                   # is the key right?

code = code_from_url(request_url)                # ?arcadia_code=... from the address the player arrived at
if code:
    session = arcadia.exchange(code)             # keep session["sessionId"] with the player's game state
...
arcadia.submit(session["sessionId"], raw=6, details={"guesses": 6})
```

It retries network failures, 429 and 5xx answers (Arcadia's free host can take about a minute to wake up) and raises
`ArcadiaError(status, message)` at once for anything else. Other languages: the three calls above are plain JSON over HTTPS.

## Keys and rotating them

- Arcadia holds one key per game in `ARCADIA_PARTNER_KEY_<GAME KEY, upper case, - as _>` (at least 24 random characters).
- To rotate with no downtime: set `ARCADIA_PARTNER_KEY_<GAME>_NEXT` on Arcadia to the new key (both now work), update
  your server to the new key, then on Arcadia move the new key into `ARCADIA_PARTNER_KEY_<GAME>` and delete `_NEXT`.
- Don't give a game whose key ends in `_next` to anyone; that spelling is reserved for rotation.

## What is verified, game by game

"Verified" means a result Arcadia is willing to rank, not that it is impossible to cheat. This table says where the trust sits.

| Game | Type | What stops a faked score | What doesn't |
|---|---|---|---|
| **Number Hunt** (`dummy-verified`) | Verified, run by Arcadia | Arcadia holds the secret number and counts the guesses; the browser only sends guesses. | Nothing found: the score is computed entirely by the server. |
| **Westerndle** | Partner, `external` | The result arrives from Westerndle's server with the partner key, for a player Arcadia itself launched; the score range is checked and a day scores once. Westerndle counts the guesses against its own answer. | The *answer* can be learned by playing the day's puzzle on Westerndle's own site outside Arcadia and then opening it from Arcadia. Also, Arcadia trusts Westerndle's server: if its key leaks, anyone holding it can post scores for players who recently launched the game. |
| **Signal Lock** (`dummy-arcade`) | Sandboxed browser game | Scores are stored as **unverified**, are range-checked, can't beat the minimum play time, and never count in leagues, XP or achievements. | Everything: the game runs in the player's browser, so its score can be edited. It only appears on boards labelled unverified. |
| **Noise Floor** | Sandboxed browser game | Same as Signal Lock. | Same: client-reported and unverified. A server-side port would make it verified. |

## Tested and not tested

Tested here (automatically, on SQLite and PostgreSQL 16): the whole flow, code single use and expiry, replay and conflict
rules, session expiry, key checks including rotation, per-game rate limits, banned players, guest sign-in, account deletion, the
Python client's retry behaviour, and the flow over real HTTP with the client (`e2e/partner.py`).

Not tested: a live partner (Westerndle has not been changed to use this API; it still uses the older call), behaviour on
Render's free tier while it wakes up, and the client against Python 3.9 (it was run on 3.13).
