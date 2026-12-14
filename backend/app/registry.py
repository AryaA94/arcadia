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
from pathlib import Path

from .scoring import ScoreRuleError, validate_rule

log = logging.getLogger("arcadia.registry")
KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}$")
TYPES = ("verified", "sandboxed", "external")
CADENCES = ("daily", "anytime")
VERIFIED_FUNCTIONS = ("new_game", "view", "act", "result")
COVER_EXTENSIONS = (".svg", ".png", ".jpg", ".jpeg", ".webp")
# What a sandboxed game may ask for beyond plain scripts: compile WebAssembly, load Google Fonts. Nothing else.
CAPABILITIES = ("wasm", "fonts")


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
    module: types.ModuleType | None = field(default=None, compare=False, repr=False)

    @property
    def verified(self) -> bool:
        """Whether this game's scores are verified: a server computed them (the hub's, or an external game's own)."""
        return self.type != "sandboxed"

    @property
    def external(self) -> bool:
        return self.type == "external"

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


def load_game(folder: Path) -> GameDef:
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
        cover=cover, score=m["score"], folder=folder, min_seconds=float(m.get("minSeconds", 0)), capabilities=tuple(dict.fromkeys(caps)), url=url, module=module,
    )


class Registry:
    def __init__(self, games: dict[str, GameDef], errors: dict[str, str]):
        self.games = games
        self.errors = errors

    def get(self, key: str) -> GameDef | None:
        return self.games.get(key)

    def all(self) -> list[GameDef]:
        return sorted(self.games.values(), key=lambda g: g.name.lower())


def load_registry(games_dir: Path, strict: bool = False) -> Registry:
    games: dict[str, GameDef] = {}
    errors: dict[str, str] = {}
    if games_dir.is_dir():
        for folder in sorted(p for p in games_dir.iterdir() if p.is_dir() and not p.name.startswith((".", "_"))):
            try:
                games[folder.name] = load_game(folder)
            except Exception as e:  # a broken game must not take the hub down
                errors[folder.name] = f"{type(e).__name__}: {e}"
                log.error("skipping game '%s': %s", folder.name, errors[folder.name])
    if strict and errors:
        raise RegistryError("; ".join(f"{k}: {v}" for k, v in errors.items()))
    return Registry(games, errors)
