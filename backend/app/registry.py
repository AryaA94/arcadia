"""The game registry: every folder under games/ with a valid manifest.json is a game.

Nothing else in the hub names a game. Adding one means adding a folder; the API, the Today and
Arcade pages, scoring and leagues all read from here.
"""

from __future__ import annotations

import importlib
import json
import logging
import re
import sys
import types
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from .scoring import ScoreRuleError, validate_rule

log = logging.getLogger("arcadia.registry")
KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}$")
TYPES = ("verified", "sandboxed", "external")
CADENCES = ("daily", "anytime")
VERIFIED_FUNCTIONS = ("new_game", "view", "act", "result")
COVER_EXTENSIONS = (".svg", ".png", ".jpg", ".jpeg", ".webp")
# What a sandboxed game may ask for beyond plain scripts: compile WebAssembly, load Google Fonts. Nothing else.
CAPABILITIES = ("wasm", "eval", "fonts")
# What a game can say it supports. A fixed list, so the store's filters stay meaningful.
FEATURES = ("single-player", "multiplayer", "daily-challenge", "touch-friendly", "keyboard", "sound")
# Genres come from games/genres.json ({"puzzle": "Puzzle", ...}); a manifest may only use ids listed there.
DEFAULT_GENRES = {"puzzle": "Puzzle", "trivia": "Trivia", "arcade": "Arcade", "action": "Action", "strategy": "Strategy", "casual": "Casual"}
IMAGE_EXTENSIONS = COVER_EXTENSIONS
# Leaderboard metrics a manifest may ask for (computed in leaderboards.py from stored results).
BOARD_METRICS = ("best", "total", "average", "plays", "win_rate", "streak", "best_streak", "avg_guesses")
# Card and launch animations a manifest may pick (drawn by frontend/src/components/GameMotion.tsx).
MOTIONS = ("tiles", "digits", "radar", "sonar")
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
BOARD_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,23}$")
DEFAULT_BOARDS = (
    {"id": "best", "label": "Best score", "metric": "best", "minPlays": 1},
    {"id": "average", "label": "Average score", "metric": "average", "minPlays": 3},
)
ACHIEVEMENT_RULES = ("plays_at_least", "score_at_least", "perfect", "days_played_at_least", "streak_days_at_least")
TAG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,23}$")


class RegistryError(ValueError):
    pass


@dataclass(frozen=True)
class GameDef:
    key: str
    name: str
    tagline: str
    type: str  # verified | sandboxed
    cadence: str  # daily | anytime
    cover: str  # file inside the game's folder
    score: dict
    folder: Path
    min_seconds: float = 0.0  # sandboxed games: fastest believable play
    capabilities: tuple[str, ...] = ()  # sandboxed games: extra things the page's CSP lets it do
    url: str | None = None  # external games: where the game lives
    description: str = ""  # the long text on the game's page
    genres: tuple[str, ...] = ()
    tags: tuple[str, ...] = ()
    features: tuple[str, ...] = ()
    developer: dict = field(default_factory=dict, compare=False)  # {"name": ..., "url": ...}
    version: str | None = None
    release_date: date | None = None
    banner: str | None = None  # wide artwork for the store's carousel
    screenshots: tuple[str, ...] = ()
    featured: bool = False  # the author's wish; an admin can override it at runtime
    theme: dict | None = field(default=None, compare=False)  # {"accent": "#rrggbb", "motion": one of MOTIONS}: colour and animation on the game's card and play page
    boards: tuple[dict, ...] = DEFAULT_BOARDS  # the leaderboards this game offers
    achievements: tuple[dict, ...] = ()  # what players can earn here (verified games only)
    module: types.ModuleType | None = field(default=None, compare=False, repr=False)

    @property
    def verified(self) -> bool:
        """Whether this game's scores are verified: a server computed them (the hub's, or an external game's own)."""
        return self.type != "sandboxed"

    @property
    def external(self) -> bool:
        return self.type == "external"

    @property
    def images(self) -> tuple[str, ...]:
        """Every image file the hub may serve for a game that isn't a sandboxed page."""
        return (self.cover, *( [self.banner] if self.banner else [] ), *self.screenshots)

    def file_url(self, name: str) -> str:
        return f"/api/game-files/{self.key}/{name}"

    def meta(self) -> dict:
        """Everything the store shows about a game that doesn't change while the server runs."""
        return {
            **self.public(),
            "description": self.description,
            "genres": list(self.genres),
            "tags": list(self.tags),
            "features": list(self.features),
            "developer": self.developer or None,
            "version": self.version,
            "releaseDate": self.release_date.isoformat() if self.release_date else None,
            "banner": self.file_url(self.banner) if self.banner else None,
            "screenshots": [self.file_url(s) for s in self.screenshots],
            "external": self.external,
            "leaderboards": list(self.boards),
            "achievements": [{k: a[k] for k in ("id", "name", "description", "xp")} for a in self.achievements],
        }

    def public(self) -> dict:
        return {
            "key": self.key,
            "name": self.name,
            "tagline": self.tagline,
            "type": self.type,
            "cadence": self.cadence,
            "verified": self.verified,
            "cover": f"/api/game-files/{self.key}/{self.cover}",
            "score": {k: v for k, v in self.score.items() if k in ("mode", "min", "max", "higherIsBetter", "label", "steps")},
            "entry": f"/api/game-files/{self.key}/index.html" if self.type == "sandboxed" else None,
            "theme": self.theme,
        }


def _load_server_module(key: str, folder: Path) -> types.ModuleType:
    """Import games/<key>/server.py as a package member, so it can import its own helper modules."""
    if "nfgames" not in sys.modules:
        sys.modules["nfgames"] = types.ModuleType("nfgames")
        sys.modules["nfgames"].__path__ = []  # type: ignore[attr-defined]
    pkg_name = f"nfgames.{key.replace('-', '_')}"
    for name in [n for n in sys.modules if n == pkg_name or n.startswith(pkg_name + ".")]:
        del sys.modules[name]  # reload cleanly when an app is created again
    pkg = types.ModuleType(pkg_name)
    pkg.__path__ = [str(folder)]  # type: ignore[attr-defined]
    sys.modules[pkg_name] = pkg
    importlib.invalidate_caches()
    return importlib.import_module(f"{pkg_name}.server")


def load_game(folder: Path, genres: dict[str, str] | None = None) -> GameDef:
    genres = DEFAULT_GENRES if genres is None else genres
    manifest_path = folder / "manifest.json"
    if not manifest_path.is_file():
        raise RegistryError("no manifest.json")
    try:
        m = json.loads(manifest_path.read_text())
    except json.JSONDecodeError as e:
        raise RegistryError(f"manifest.json is not valid JSON: {e}") from None
    key = m.get("key")
    if key != folder.name or not isinstance(key, str) or not KEY_RE.match(key):
        raise RegistryError(f"key must match the folder name '{folder.name}' (lowercase letters, digits, dashes)")
    for required in ("name", "type", "cadence", "cover", "score"):
        if required not in m:
            raise RegistryError(f"missing '{required}'")
    if m["type"] not in TYPES:
        raise RegistryError(f"type must be one of {TYPES}")
    if m["cadence"] not in CADENCES:
        raise RegistryError(f"cadence must be one of {CADENCES}")
    if m["type"] != "sandboxed" and m["cadence"] != "daily":
        raise RegistryError("verified and external games are daily for now (one result per player per day)")
    cover = m["cover"]
    if "/" in cover or ".." in cover or not cover.lower().endswith(COVER_EXTENSIONS) or not (folder / cover).is_file():
        raise RegistryError(f"cover '{cover}' must be an image file in the game's folder")
    try:
        validate_rule(m["score"])
    except ScoreRuleError as e:
        raise RegistryError(str(e)) from None
    caps = m.get("capabilities", [])
    if not isinstance(caps, list) or any(c not in CAPABILITIES for c in caps):
        raise RegistryError(f"capabilities must be a list drawn from {CAPABILITIES}")
    if caps and m["type"] != "sandboxed":
        raise RegistryError("capabilities only apply to sandboxed games")
    url = m.get("url")
    if m["type"] == "external":
        local = isinstance(url, str) and url.startswith(("http://localhost", "http://127.0.0.1"))
        if not isinstance(url, str) or not (url.startswith("https://") or local) or any(c in url for c in " \t\r\n"):
            raise RegistryError("external games need a \"url\" that starts with https://")
    elif url is not None:
        raise RegistryError("\"url\" only applies to external games")
    meta = _read_store_fields(m, folder, genres)
    module = None
    if m["type"] == "verified":
        if not (folder / "server.py").is_file():
            raise RegistryError("verified games need server.py")
        module = _load_server_module(key, folder)
        missing = [f for f in VERIFIED_FUNCTIONS if not callable(getattr(module, f, None))]
        if missing:
            raise RegistryError(f"server.py is missing: {', '.join(missing)}")
    elif m["type"] == "sandboxed" and not (folder / "index.html").is_file():
        raise RegistryError("sandboxed games need index.html")
    return GameDef(
        key=key, name=str(m["name"]), tagline=str(m.get("tagline", "")), type=m["type"], cadence=m["cadence"],
        cover=cover, score=m["score"], folder=folder, min_seconds=float(m.get("minSeconds", 0)), capabilities=tuple(dict.fromkeys(caps)), url=url, module=module, **meta,
    )


def _image(folder: Path, name: object, what: str) -> str:
    if not isinstance(name, str) or "/" in name or ".." in name or not name.lower().endswith(IMAGE_EXTENSIONS) or not (folder / name).is_file():
        raise RegistryError(f"{what} '{name}' must be an image file in the game's folder")
    return name


def _read_store_fields(m: dict, folder: Path, genres: dict[str, str]) -> dict:
    """The optional store information in a manifest. Every field has a check, so a typo is an error, not a blank page."""
    out: dict = {}
    desc = m.get("description", "")
    if not isinstance(desc, str) or len(desc) > 3000:
        raise RegistryError("description must be text of at most 3000 characters")
    out["description"] = desc.strip()
    g = m.get("genres", [])
    if not isinstance(g, list) or len(g) > 3 or any(x not in genres for x in g):
        raise RegistryError(f"genres must be up to 3 of {sorted(genres)}")
    out["genres"] = tuple(dict.fromkeys(g))
    t = m.get("tags", [])
    if not isinstance(t, list) or len(t) > 8 or any(not isinstance(x, str) or not TAG_RE.match(x) for x in t):
        raise RegistryError("tags must be up to 8 short lowercase words (letters, digits, dashes)")
    out["tags"] = tuple(dict.fromkeys(t))
    f = m.get("features", [])
    if not isinstance(f, list) or any(x not in FEATURES for x in f):
        raise RegistryError(f"features must be a list drawn from {FEATURES}")
    out["features"] = tuple(dict.fromkeys(f))
    dev = m.get("developer", {})
    if not isinstance(dev, dict) or set(dev) - {"name", "url"} or (dev and not isinstance(dev.get("name"), str)):
        raise RegistryError('developer must look like {"name": "...", "url": "https://..."}')
    if dev.get("url") is not None and not (isinstance(dev["url"], str) and dev["url"].startswith("https://")):
        raise RegistryError("developer url must start with https://")
    out["developer"] = {k: str(v)[:80 if k == "name" else 200] for k, v in dev.items()}
    v = m.get("version")
    if v is not None and not (isinstance(v, str) and 0 < len(v) <= 20):
        raise RegistryError("version must be a short text such as \"1.2.0\"")
    out["version"] = v
    rd = m.get("releaseDate")
    try:
        out["release_date"] = date.fromisoformat(rd) if rd is not None else None
    except (TypeError, ValueError):
        raise RegistryError("releaseDate must be a date like 2026-12-31") from None
    out["banner"] = _image(folder, m["banner"], "banner") if m.get("banner") is not None else None
    theme = m.get("theme")
    if theme is not None:
        if not isinstance(theme, dict) or set(theme) - {"accent", "motion"} or not isinstance(theme.get("accent"), str) or not HEX_COLOR_RE.match(theme["accent"]) or theme.get("motion") not in MOTIONS:
            raise RegistryError(f'theme must look like {{"accent": "#69e2ff", "motion": one of {", ".join(MOTIONS)}}}')
        theme = {"accent": theme["accent"].lower(), "motion": theme["motion"]}
    out["theme"] = theme
    shots = m.get("screenshots", [])
    if not isinstance(shots, list) or len(shots) > 8:
        raise RegistryError("screenshots must be a list of up to 8 image files")
    out["screenshots"] = tuple(_image(folder, s, "screenshot") for s in shots)
    if not isinstance(m.get("featured", False), bool):
        raise RegistryError("featured must be true or false")
    out["featured"] = bool(m.get("featured", False))
    out["boards"] = _read_boards(m)
    out["achievements"] = _read_achievements(m)
    return out


def _read_achievements(m: dict) -> tuple[dict, ...]:
    """Achievements a game offers. The server awards them from verified results; the manifest only describes them."""
    items = m.get("achievements", [])
    if not isinstance(items, list) or len(items) > 12:
        raise RegistryError("achievements must be a list of up to 12")
    out, seen = [], set()
    for a in items:
        if not isinstance(a, dict) or set(a) - {"id", "name", "description", "xp", "rule"}:
            raise RegistryError('each achievement looks like {"id": "...", "name": "...", "description": "...", "rule": {"type": "plays_at_least", "value": 1}}')
        aid, name, desc = a.get("id"), a.get("name"), a.get("description")
        if not isinstance(aid, str) or not BOARD_ID_RE.match(aid) or aid in seen:
            raise RegistryError("achievement ids must be unique short lowercase words")
        if not isinstance(name, str) or not 1 <= len(name) <= 40 or not isinstance(desc, str) or not 1 <= len(desc) <= 140:
            raise RegistryError("an achievement needs a name (up to 40 characters) and a description (up to 140)")
        xp = a.get("xp", 25)
        if isinstance(xp, bool) or not isinstance(xp, int) or not 0 <= xp <= 100:
            raise RegistryError("achievement xp must be a whole number from 0 to 100")
        rule = a.get("rule")
        if not isinstance(rule, dict) or rule.get("type") not in ACHIEVEMENT_RULES or set(rule) - {"type", "value"}:
            raise RegistryError(f"an achievement rule's type must be one of {ACHIEVEMENT_RULES}")
        value = rule.get("value", 100 if rule["type"] == "perfect" else None)
        if rule["type"] == "perfect":
            value = 100
        elif isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= (100 if rule["type"] == "score_at_least" else 1000):
            raise RegistryError("an achievement rule needs a whole number value (score_at_least: 1 to 100)")
        seen.add(aid)
        out.append({"id": aid, "name": name, "description": desc, "xp": xp, "rule": {"type": rule["type"], "value": value}})
    if out and m.get("type") == "sandboxed":
        raise RegistryError("achievements need a verified or partner game: a browser game's results can't be trusted")
    return tuple(out)


def _read_boards(m: dict) -> tuple[dict, ...]:
    """A game's leaderboards: which numbers players are ranked by. Omitted means the defaults (best and average score)."""
    boards = m.get("leaderboards")
    if boards is None:
        return DEFAULT_BOARDS
    if not isinstance(boards, list) or not 1 <= len(boards) <= 6:
        raise RegistryError("leaderboards must be a list of 1 to 6 boards")
    out, seen = [], set()
    for b in boards:
        if not isinstance(b, dict) or set(b) - {"id", "label", "metric", "minPlays"}:
            raise RegistryError('each leaderboard looks like {"id": "best", "label": "Best score", "metric": "best"}')
        bid, label, metric = b.get("id"), b.get("label"), b.get("metric")
        if not isinstance(bid, str) or not BOARD_ID_RE.match(bid) or bid in seen:
            raise RegistryError("leaderboard ids must be unique short lowercase words")
        if not isinstance(label, str) or not 1 <= len(label) <= 40:
            raise RegistryError("a leaderboard label must be 1 to 40 characters")
        if metric not in BOARD_METRICS:
            raise RegistryError(f"leaderboard metric must be one of {BOARD_METRICS}")
        mp = b.get("minPlays", 1 if metric in ("best", "total", "plays", "streak", "best_streak") else 3)
        if isinstance(mp, bool) or not isinstance(mp, int) or not 1 <= mp <= 50:
            raise RegistryError("minPlays must be a whole number from 1 to 50")
        if metric in ("streak", "best_streak") and m.get("cadence") != "daily":
            raise RegistryError("streak leaderboards need a daily game")
        seen.add(bid)
        out.append({"id": bid, "label": label, "metric": metric, "minPlays": mp})
    return tuple(out)


def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text()) if path.is_file() else default
    except json.JSONDecodeError as e:
        raise RegistryError(f"{path.name} is not valid JSON: {e}") from None


class Registry:
    def __init__(self, games: dict[str, GameDef], errors: dict[str, str], genres: dict[str, str] | None = None, collections: list[dict] | None = None):
        self.games = games
        self.errors = errors
        self.genres = genres if genres is not None else dict(DEFAULT_GENRES)
        self.collections = collections or []

    def get(self, key: str) -> GameDef | None:
        return self.games.get(key)

    def all(self) -> list[GameDef]:
        return sorted(self.games.values(), key=lambda g: g.name.lower())


def load_registry(games_dir: Path, strict: bool = False) -> Registry:
    games: dict[str, GameDef] = {}
    errors: dict[str, str] = {}
    genres = _read_json(games_dir / "genres.json", dict(DEFAULT_GENRES))
    if not isinstance(genres, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in genres.items()):
        raise RegistryError('games/genres.json must look like {"puzzle": "Puzzle"}')
    collections = _read_collections(_read_json(games_dir / "collections.json", []))
    if games_dir.is_dir():
        for folder in sorted(p for p in games_dir.iterdir() if p.is_dir() and not p.name.startswith((".", "_"))):
            try:
                games[folder.name] = load_game(folder, genres)
            except Exception as e:  # a broken game must not take the hub down
                errors[folder.name] = f"{type(e).__name__}: {e}"
                log.error("skipping game '%s': %s", folder.name, errors[folder.name])
    if strict and errors:
        raise RegistryError("; ".join(f"{k}: {v}" for k, v in errors.items()))
    return Registry(games, errors, genres, collections)


def _read_collections(raw) -> list[dict]:
    """Curated shelves from games/collections.json: [{"id", "name", "description", "games": [...]}] or a "match" rule."""
    if not isinstance(raw, list):
        raise RegistryError("collections.json must be a list")
    out = []
    for c in raw:
        if not isinstance(c, dict) or not isinstance(c.get("id"), str) or not isinstance(c.get("name"), str):
            raise RegistryError('each collection needs an "id" and a "name"')
        match = c.get("match", {})
        games = c.get("games", [])
        if not isinstance(games, list) or not isinstance(match, dict) or set(match) - {"cadence", "type", "genre", "feature", "verified"}:
            raise RegistryError(f"collection '{c['id']}': \"games\" is a list of keys; \"match\" may use cadence, type, genre, feature, verified")
        out.append({"id": c["id"], "name": c["name"], "description": str(c.get("description", "")), "games": [str(g) for g in games], "match": match})
    return out
