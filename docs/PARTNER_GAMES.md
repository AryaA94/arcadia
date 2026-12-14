# Partner games (a game on its own website)

> New integrations should use the session-based Integration API in `INTEGRATION_API.md` (one-time launch code, one result
> per session, a Python client, key rotation). The call described here still works and is what Westerndle uses today.

Westerndle keeps running as its own site. When someone opens it from Arcadia and finishes the daily puzzle, its server
tells Arcadia and the score lands on the leaderboard. Unfinished games save nothing.

```
Player ── "Play Westerndle" ──▶ Arcadia   POST /api/games/westerndle/launch
                                          ◀── https://westerndle…/?arcadia=<signed token>
Player ── opens that address ──▶ Westerndle (keeps the token, removes it from the address bar)
Player finishes the puzzle  ──▶ Westerndle's server
Westerndle's server ──▶ Arcadia   POST /api/partner/westerndle/score   Authorization: Bearer <partner key>
                                  { token, raw, playKey: "2026-12-12", details }
```

## Why a player can't fake a score

- The score only ever travels server to server, with a key that only the two servers know.
- The token says *who* played (signed with `ARCADIA_SECRET`, expires after 36 hours, only valid for that game). It carries no score.
- Arcadia checks the key (constant-time), the token, that `raw` is inside the range in the manifest, and that the day is today
  or yesterday in Arcadia's time zone. A second report for the same day returns the first result and changes nothing.

Known gap (the same one Westerndle already has): someone can play today's puzzle on Westerndle's site *without* a token,
learn the answer, then open it from Arcadia. Westerndle only reports games finished with a token.

## Turning it on

1. Make a long random key (at least 24 characters), for example `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`.
2. Arcadia on Render, Environment: `ARCADIA_PARTNER_KEY_WESTERNDLE` = that key. (For a game with key `my-game`, the variable is `ARCADIA_PARTNER_KEY_MY_GAME`.)
3. Westerndle on Render, Environment: `ARCADIA_URL` = `https://arcadia-r7vd.onrender.com` and `ARCADIA_PARTNER_KEY` = the same key.
4. Westerndle's address must match `url` in `games/westerndle/manifest.json`.

With either variable missing on Westerndle, it behaves exactly as before.

## Adding another partner game

1. `games/<key>/manifest.json` with `"type": "external"`, `"url": "https://…"`, `"cadence": "daily"` and a `score` rule, plus a cover.
2. `ARCADIA_PARTNER_KEY_<KEY>` on Arcadia.
3. In the game's own server, read the `?arcadia=` token when the page loads, and when a game finishes, post to
   `/api/partner/<key>/score` as above. Retry on failure: Arcadia's free host may be waking up (about a minute).
