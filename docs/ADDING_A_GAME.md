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

(No comments in the real file.)

### Store information (all optional)

These fill the store, the game's page and the search. Every one is checked when the hub starts; a typo makes the game
fail to load with a clear message instead of showing a blank page.

```json
{
  "description": "Long text for the game's page (max 3000 characters).",
  "genres": ["puzzle", "trivia"],          // up to 3 ids from games/genres.json
  "tags": ["campus", "daily"],             // up to 8 lowercase words
  "features": ["single-player", "daily-challenge", "touch-friendly"],  // single-player, multiplayer, daily-challenge, touch-friendly, keyboard, sound
  "developer": { "name": "You", "url": "https://example.com" },       // url must be https
  "version": "1.0.0",
  "releaseDate": "2026-12-31",
  "banner": "banner.svg",                  // wide art (about 1280x540) for the carousel and game page. Art only: the page draws the title over it
  "screenshots": ["screenshot-1.png"],     // up to 8 images in the folder
  "featured": true                         // wants a place in the carousel; an administrator can override it
}
```

Only use true information: real screenshots of the running game, the real release date. Fields you leave out are simply
not shown (there are no placeholder screenshots or invented ratings). Images must be listed here to be served; other files
in a verified or partner game's folder are never public. `games/genres.json` is the list of genres
(`{"puzzle": "Puzzle", ...}`) and `games/collections.json` defines the store's shelves, either by rule
(`{"id": "daily", "name": "Daily challenges", "match": {"cadence": "daily"}}`; `match` takes `cadence`, `type`, `genre`,
`feature`, `verified`) or by list (`"games": ["a", "b"]`).

Names, art and text live in the repository, so they are versioned and survive redeploys (Render's disk is wiped on every
deploy). The admin area (`/admin`, Games) only switches runtime state: hide a game from players, or pin it to the carousel. A bad manifest doesn't take the hub down: that game is skipped, and `/api/health`
lists the reason under `gameErrors` in dev.

### Theme (optional)

```json
"theme": {"accent": "#69e2ff", "motion": "sonar"}
```

`accent` is the game's colour as `#rrggbb`. `motion` is the animation its card plays on hover and its play page plays once on
opening: `tiles` (guess tiles flip), `digits` (number wheels roll), `radar` (a target lock-on) or `sonar` (a beacon sinks on a cable and pings).
Games without a theme simply don't animate. Nothing animates for visitors whose device asks for reduced motion.
A game that leaves the hub (`external`) opens in a new tab.

### Leaderboards (optional)

Every game gets two boards by default: best score and average score. A verified or partner game can declare its own, up to six:

```json
"leaderboards": [
  {"id": "best", "label": "Best score", "metric": "best"},
  {"id": "streak", "label": "Current win streak", "metric": "streak"},
  {"id": "average", "label": "Average score", "metric": "average", "minPlays": 5}
]
```

`metric` is one of `best`, `total`, `average`, `plays`, `win_rate`, `streak`, `best_streak`, `avg_guesses`; the server computes
all of them from stored results. `minPlays` (1 to 50) keeps a single lucky play off an average. Boards cover today, this week,
this month and all time (streaks are all-time only), for everyone or friends. A verified game's boards count verified scores; a
browser game's boards count unverified scores and say so on the page.

### Achievements (optional, verified and partner games only)

```json
"achievements": [
  {"id": "first-hunt", "name": "First hunt", "description": "Win your first game.", "xp": 25,
   "rule": {"type": "plays_at_least", "value": 1}}
]
```

Up to 12. Rule types: `plays_at_least`, `score_at_least` (points), `perfect`, `days_played_at_least`, `streak_days_at_least`.
Only the server awards them, from verified results; a browser game can't declare any because its results can't be trusted.
Every verified play also earns XP (10, plus 1 per 5 points), and a few global achievements apply to all games.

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

`ctx` has `day` (the hub's local date), `key`, and `secret` (set `ARCADIA_SECRET`). Helper modules in the folder
can be imported relatively (`from .logic import ...`). When `result()` returns a number, the server writes a verified
score and the game is closed.

`ui/index.tsx` default-exports a React component taking `VerifiedGameProps` from `@hub/types`: `view`, `info`, `busy`,
and `act(action)`, which rejects with the server's message on a bad move. See `games/dummy-verified/`.

## External game (its own website, verified)

For a game that already runs as its own site and server. The folder holds only `manifest.json` (with `"type": "external"`
and an `https://` `"url"`) and the cover. The hub sends the player there signed in and the game's server reports the
finished score back. Setup and the exact calls are in `docs/INTEGRATION_API.md` (the older call is in `docs/PARTNER_GAMES.md`).

## Sandboxed game (browser, unverified)

Needs `index.html`. Optional `"minSeconds"` in the manifest sets the fastest believable play; faster scores are refused.

```html
<script src="/api/game-files/_sdk/arcadia-sdk.js"></script>
<script>
  Arcadia.ready().then(info => { /* info.canSave is false when nobody is signed in */ });
  // when a play ends:
  Arcadia.submitScore(27).then(r => r.accepted ? console.log(r.points) : console.log(r.error));
</script>
```

The hub loads it in `<iframe sandbox="allow-scripts">` with a CSP that blocks all network access from the game.
It has no cookies and no way to call the API: it can only post a score to the hub, which saves it with
`verified = false`. Unverified scores show on the player's profile and in the Arcade, and are excluded from leagues and
friend totals in the query itself. See `games/dummy-arcade/`.

### Saved data

A sandboxed frame has no `localStorage` of its own, so the SDK installs one that the hub keeps: per game and per signed-in
player, in the hub's own browser storage, capped at 256 KB. Code that already calls `localStorage.getItem/setItem` keeps
working. The saved data arrives with the hub's reply, so wait for it before the first read:
`Arcadia.ready(2500).then(start)`. The timeout lets the same page run on its own outside the hub.

### Capabilities

The CSP is the same for every sandboxed game unless the manifest asks for more, with `"capabilities"`:

| name    | what it allows                                                                  |
|---------|---------------------------------------------------------------------------------|
| `wasm`  | compiling WebAssembly (`'wasm-unsafe-eval'`), for games built with Emscripten, Rust or similar |
| `eval`  | building functions at run time (`'unsafe-eval'`); Emscripten's embind does this unless it is built with `-sDYNAMIC_EXECUTION=0`. Prefer fixing the build; ask for this only if you can't |
| `fonts` | stylesheets from fonts.googleapis.com and fonts from fonts.gstatic.com           |

None of them lets a game send anything anywhere: `connect-src` stays `'none'`. Anything else is refused by the registry.

To use a game you've already written for the browser, add the manifest and the two SDK calls. Keep its assets in the
folder (relative URLs work, including ES modules and fonts); it can't fetch from other sites. `games/clean-cut/` is a
full example: a Three.js game in plain modules, with no build step.

## Noise Floor

`games/noise-floor/` is a real game built this way: C++ compiled to WebAssembly, in one HTML file. Its manifest asks for
`wasm` and `fonts`, its score is the total of a solo daily dive (0 to 700, which is 7 questions at up to 100 points), and
its answer counts and daily progress live in the hub's saved data. The hooks are added to the built file by a script, so
a new build of the game never needs hand edits:

```bash
make import-noise-floor SRC=path/to/noise-floor/web/dist/index.html
```

The importer stops with a message if the file isn't the page it expects. Course dives, precision dives and pass-and-play
dives report nothing, the same rule the game's own leaderboard used.
