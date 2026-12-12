# Adding a game

Create a folder under `games/`. You don't edit any hub page, route or list: the API scans `games/*/manifest.json`,
and the frontend finds verified-game screens by the pattern `games/*/ui/index.tsx`.

## manifest.json (both types)

```json
{
  "key": "my-game",              // must equal the folder name: lowercase letters, digits, dashes
  "name": "My Game",
  "tagline": "One line shown on the card.",
  "type": "verified",            // "verified" or "sandboxed"
  "cadence": "daily",            // "daily" (Today tab) or "anytime" (Arcade tab)
  "cover": "cover.svg",          // poster art in the folder: svg, png, jpg, webp. Portrait 2:3 (e.g. 400x600); keep the bottom ~15% clear, the hub puts a status chip there
  "score": { "mode": "linear", "min": 0, "max": 100, "higherIsBetter": true }
}
```

(No comments in the real file.) A bad manifest doesn't take the hub down: that game is skipped, and `/api/health`
lists the reason under `gameErrors` in dev.

### Score conversion to 0-100

The game reports its own raw number; the hub converts it, and stores both.

| mode | fields | result |
|---|---|---|
| `linear` | `min`, `max`, optional `higherIsBetter: false` | straight line from `min` to `max`. Use `false` for times or strokes, where lower wins |
| `table` | `steps: [[raw, points], ...]` | the points of the highest step whose raw value is reached |

A raw score outside the declared range is **rejected**, not clamped. Declare `min` and `max` to match what the game can produce.

## Verified game (server-scored)

Needs `server.py` and `ui/index.tsx`. Only daily for now: one server-held game per player per day.

`server.py` exports:

```python
from app.gamekit import GameError

def new_game(ctx) -> dict: ...          # private state for ctx.day. May hold the answer
def view(state) -> dict: ...            # what the browser may see. Never include the answer while playing
def act(state, action, ctx) -> dict: ...  # apply a move, return the new state; raise GameError("message") for a bad move
def result(state) -> float | None: ...  # raw score once finished, else None
def info() -> dict: ...                 # optional: static public data (e.g. an autocomplete list)
```

`ctx` has `day` (the hub's local date), `key`, and `secret` (set `NOISEFLOOR_SECRET`). Helper modules in the folder
can be imported relatively (`from .logic import ...`). When `result()` returns a number, the server writes a verified
score and the game is closed.

`ui/index.tsx` default-exports a React component taking `VerifiedGameProps` from `@hub/types`: `view`, `info`, `busy`,
and `act(action)`, which rejects with the server's message on a bad move. See `games/dummy-verified/` (small) and
`games/westerndle/` (real).

## Sandboxed game (browser, unverified)

Needs `index.html`. Optional `"minSeconds"` in the manifest sets the fastest believable play; faster scores are refused.

```html
<script src="/api/game-files/_sdk/noisefloor-sdk.js"></script>
<script>
  NoiseFloor.ready().then(info => { /* info.canSave is false when nobody is signed in */ });
  // when a play ends:
  NoiseFloor.submitScore(27).then(r => r.accepted ? console.log(r.points) : console.log(r.error));
</script>
```

The hub loads it in `<iframe sandbox="allow-scripts">` with a CSP that blocks all network access from the game.
It has no cookies, no storage and no way to call the API: it can only post a score to the hub, which saves it with
`verified = false`. Unverified scores show on the player's profile and in the Arcade, and are excluded from leagues and
friend totals in the query itself. See `games/dummy-arcade/`.

To use a game you've already written for the browser, add the manifest and the two SDK calls. Keep its assets in the
folder (relative URLs work); it can't fetch from other sites.
