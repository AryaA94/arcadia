"""The store: browsing and searching games, a game's page, favourites, and a player's library.

Everything shown here is either from a game's manifest or counted from real play (scores, launches, sessions).
Nothing is estimated or invented: a game nobody has finished yet shows no "popular" or "trending" badge.
"""

from __future__ import annotations

import difflib
import time
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .db import ArcadeRun, Favorite, GameSession, Launch, Score, User
from .deps import current_user, rate_limit, require_user, today
from .games import _status_for, get_game
from .overrides import enabled_games, is_featured
from .registry import FEATURES, GameDef

router = APIRouter(prefix="/api")

SORTS = ("featured", "popular", "trending", "newest", "name", "relevance")
POPULAR_DAYS = 30
SHELF = 8  # games per shelf on the store page


# --- counting real play -------------------------------------------------------------------------------------------


def _since(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


def game_stats(request: Request) -> dict[str, dict]:
    """Per game: finished plays and distinct players, all time and recent. Counted from the scores table and cached
    briefly, because the store page is the busiest page and the numbers don't need to be to-the-second."""
    state = request.app.state
    ttl = state.settings.catalog_cache_seconds
    cached = getattr(state, "stats_cache", None)
    if cached and ttl > 0 and time.monotonic() - cached[0] < ttl:
        return cached[1]
    out: dict[str, dict] = {}
    live = Score.invalidated_at.is_(None)
    with state.Session() as s:
        for row in s.execute(select(Score.game_key, func.count(), func.count(func.distinct(Score.user_id))).where(live).group_by(Score.game_key)):
            out[row[0]] = {"plays": row[1], "players": row[2], "players30": 0, "plays7": 0, "plays3": 0}
        for days, field_ in ((POPULAR_DAYS, "players30"), (7, "plays7"), (3, "plays3")):
            distinct = field_.startswith("players")
            col = func.count(func.distinct(Score.user_id)) if distinct else func.count()
            for key, n in s.execute(select(Score.game_key, col).where(live, Score.created_at >= _since(days)).group_by(Score.game_key)):
                out.setdefault(key, {"plays": 0, "players": 0, "players30": 0, "plays7": 0, "plays3": 0})[field_] = n
    state.stats_cache = (time.monotonic(), out)
    return out


def _stat(stats: dict, key: str) -> dict:
    return stats.get(key) or {"plays": 0, "players": 0, "players30": 0, "plays7": 0, "plays3": 0}


def _favorite_keys(s, user: User | None) -> set[str]:
    return set(s.scalars(select(Favorite.game_key).where(Favorite.user_id == user.id))) if user else set()


def _card(request: Request, g: GameDef, stats: dict, favorites: set[str], status: dict) -> dict:
    st = _stat(stats, g.key)
    meta = g.meta()
    return {
        **{k: meta[k] for k in ("key", "name", "tagline", "type", "cadence", "verified", "cover", "score", "entry", "genres", "tags", "features", "banner", "releaseDate", "external", "theme")},
        "featured": is_featured(request, g),
        "stats": {"plays": st["plays"], "players": st["players"]},
        "isFavorite": g.key in favorites,
        "status": status.get(g.key),
    }


def _context(request: Request, user: User | None):
    """What every store response needs: the visible games, their counts, the player's favourites and today's status."""
    games = enabled_games(request)
    with request.app.state.Session() as s:
        favorites = _favorite_keys(s, user)
        status = _status_for(request, s, user)
    return games, game_stats(request), favorites, status


# --- browse and search --------------------------------------------------------------------------------------------


def _haystack(request: Request, g: GameDef) -> tuple[str, str]:
    genres = request.app.state.registry.genres
    names = " ".join([g.name, *(genres.get(x, x) for x in g.genres)]).lower()
    rest = " ".join([g.tagline, g.description, " ".join(g.tags), g.developer.get("name", "")]).lower()
    return names, rest


def _close_to_a_word(term: str, text: str) -> bool:
    """Whether `term` is a near miss for a word in `text` (one or two slipped letters). Short words must match exactly."""
    if len(term) < 4:
        return False
    return bool(difflib.get_close_matches(term, set(text.split()), n=1, cutoff=0.8))


def _relevance(request: Request, g: GameDef, terms: list[str]) -> int | None:
    """None if some word matches nothing; otherwise higher is better (title beats tags beats the long text)."""
    names, rest = _haystack(request, g)
    score = 0
    for t in terms:
        if g.name.lower().startswith(t):
            score += 6
        elif t in g.name.lower():
            score += 4
        elif t in names:
            score += 3
        elif any(t in x for x in g.tags):
            score += 2
        elif t in rest:
            score += 1
        elif _close_to_a_word(t, names + " " + " ".join(g.tags)):
            score += 1  # a typo: "westrndle" still finds Westerndle
        else:
            return None
    return score


def _sorted(games: list[GameDef], sort: str, stats: dict, relevance: dict[str, int], request: Request) -> list[GameDef]:
    by_name = sorted(games, key=lambda g: g.name.lower())
    if sort == "name":
        return by_name
    if sort == "newest":
        return sorted(by_name, key=lambda g: g.release_date.toordinal() if g.release_date else 0, reverse=True)
    if sort == "popular":
        return sorted(by_name, key=lambda g: (_stat(stats, g.key)["players30"], _stat(stats, g.key)["plays"]), reverse=True)
    if sort == "trending":
        return sorted(by_name, key=lambda g: (_stat(stats, g.key)["plays3"], _stat(stats, g.key)["plays7"]), reverse=True)
    if sort == "relevance":
        return sorted(by_name, key=lambda g: relevance.get(g.key, 0), reverse=True)
    return sorted(by_name, key=lambda g: is_featured(request, g), reverse=True)  # "featured": pinned games first, then A-Z


def _facets(request: Request, games: list[GameDef]) -> dict:
    labels = request.app.state.registry.genres
    count = lambda xs: {x: sum(1 for g in games if x in xs(g)) for x in sorted({y for g in games for y in xs(g)})}  # noqa: E731
    return {
        "genres": [{"id": k, "label": labels.get(k, k), "count": n} for k, n in count(lambda g: g.genres).items()],
        "features": [{"id": k, "count": n} for k, n in count(lambda g: g.features).items() if k in FEATURES],
        "cadence": count(lambda g: (g.cadence,)),
        "type": count(lambda g: (g.type,)),
    }


@router.get("/catalog", dependencies=[Depends(rate_limit("catalog", 600))])
def catalog(
    request: Request,
    q: str = Query(default="", max_length=80),
    genre: str | None = Query(default=None, max_length=40),
    feature: str | None = Query(default=None, max_length=40),
    cadence: Literal["daily", "anytime"] | None = None,
    type: Literal["verified", "sandboxed", "external"] | None = None,  # noqa: A002 (the query parameter's public name)
    verified: bool | None = None,
    favorites: bool = False,
    sort: Literal["featured", "popular", "trending", "newest", "name", "relevance"] | None = None,
    page: int = Query(default=1, ge=1, le=1000),
    limit: int = Query(default=24, ge=1, le=50),
    user: User | None = Depends(current_user),
):
    games, stats, favs, status = _context(request, user)
    terms = [t for t in q.lower().split() if t][:8]
    relevance: dict[str, int] = {}
    pool = []
    for g in games:
        if genre and genre not in g.genres or feature and feature not in g.features:
            continue
        if cadence and g.cadence != cadence or type and g.type != type:
            continue
        if verified is not None and g.verified != verified:
            continue
        if favorites and g.key not in favs:
            continue
        if terms:
            r = _relevance(request, g, terms)
            if r is None:
                continue
            relevance[g.key] = r
        pool.append(g)
    ordered = _sorted(pool, sort or ("relevance" if terms else "featured"), stats, relevance, request)
    total = len(ordered)
    chunk = ordered[(page - 1) * limit : page * limit]
    return {
        "items": [_card(request, g, stats, favs, status) for g in chunk],
        "total": total, "page": page, "pages": max(1, -(-total // limit)),
        "facets": _facets(request, games),
        "sort": sort or ("relevance" if terms else "featured"),
    }


# --- the store's front page ---------------------------------------------------------------------------------------


def _matches(g: GameDef, rule: dict) -> bool:
    return (
        ("cadence" not in rule or g.cadence == rule["cadence"]) and ("type" not in rule or g.type == rule["type"])
        and ("genre" not in rule or rule["genre"] in g.genres) and ("feature" not in rule or rule["feature"] in g.features)
        and ("verified" not in rule or g.verified == rule["verified"])
    )


def _last_played(s, user: User) -> dict[str, datetime]:
    """When this player last did something in each game: finished a play, started a hub game, or opened a partner game."""
    out: dict[str, datetime] = {}
    for model, col in ((Score, Score.created_at), (ArcadeRun, ArcadeRun.created_at), (GameSession, GameSession.created_at), (Launch, Launch.at)):
        for key, at in s.execute(select(model.game_key, func.max(col)).where(model.user_id == user.id).group_by(model.game_key)):
            at = at if at.tzinfo else at.replace(tzinfo=UTC)
            if key not in out or at > out[key]:
                out[key] = at
    return out


def _personal(s, user: User) -> dict[str, dict]:
    rows = s.execute(
        select(Score.game_key, func.count(), func.max(Score.points))
        .where(Score.user_id == user.id, Score.invalidated_at.is_(None)).group_by(Score.game_key)
    ).all()
    return {k: {"plays": n, "best": b} for k, n, b in rows}


@router.get("/store", dependencies=[Depends(rate_limit("catalog", 600))])
def store(request: Request, user: User | None = Depends(current_user)):
    games, stats, favs, status = _context(request, user)
    by_key = {g.key: g for g in games}
    card = lambda g: _card(request, g, stats, favs, status)  # noqa: E731
    name_sorted = sorted(games, key=lambda g: g.name.lower())

    featured = [g for g in name_sorted if is_featured(request, g)]
    recent_added = sorted((g for g in name_sorted if g.release_date), key=lambda g: g.release_date, reverse=True)[:SHELF]
    popular = sorted((g for g in name_sorted if _stat(stats, g.key)["plays"]), key=lambda g: (_stat(stats, g.key)["players30"], _stat(stats, g.key)["plays"]), reverse=True)[:SHELF]
    trending = sorted((g for g in name_sorted if _stat(stats, g.key)["plays7"]), key=lambda g: (_stat(stats, g.key)["plays3"], _stat(stats, g.key)["plays7"]), reverse=True)[:SHELF]

    recently_played: list[GameDef] = []
    recommended: list[GameDef] = []
    if user:
        with request.app.state.Session() as s:
            last = _last_played(s, user)
        recently_played = [by_key[k] for k, _ in sorted(last.items(), key=lambda kv: kv[1], reverse=True) if k in by_key][:SHELF]
        # Recommendations: games you haven't played that share genres with ones you have. No history, no recommendations.
        taste: dict[str, int] = {}
        for k in last:
            for gen in (by_key[k].genres if k in by_key else ()):
                taste[gen] = taste.get(gen, 0) + 1
        fits = [(sum(taste.get(x, 0) for x in g.genres), g) for g in name_sorted if g.key not in last]
        recommended = [g for fit, g in sorted(((f, g) for f, g in fits if f), key=lambda fg: (-fg[0], fg[1].name.lower()))][:SHELF]

    collections = []
    for c in request.app.state.registry.collections:
        members = [by_key[k] for k in c["games"] if k in by_key] if c.get("games") else [g for g in name_sorted if _matches(g, c.get("match", {}))]
        if members:
            collections.append({"id": c["id"], "name": c["name"], "description": c.get("description", ""), "games": [card(g) for g in members[:SHELF]]})

    return {
        "date": today(request).isoformat(),
        "total": len(games),
        "featured": [card(g) for g in featured],
        "recentlyAdded": [card(g) for g in recent_added],
        "popular": [card(g) for g in popular],
        "trending": [card(g) for g in trending],
        "recommended": [card(g) for g in recommended],
        "recentlyPlayed": [card(g) for g in recently_played],
        "collections": collections,
    }


# --- a game's page ------------------------------------------------------------------------------------------------


@router.get("/games/{key}/detail", dependencies=[Depends(rate_limit("catalog", 600))])
def game_detail(key: str, request: Request, user: User | None = Depends(current_user)):
    game = get_game(request, key)
    games, stats, favs, status = _context(request, user)
    st = _stat(stats, game.key)
    labels = request.app.state.registry.genres
    # "Similar" means sharing genres or tags, most in common first. A game with neither has no similar games.
    sims = []
    for g in games:
        if g.key == game.key:
            continue
        shared = 2 * len(set(g.genres) & set(game.genres)) + len(set(g.tags) & set(game.tags))
        if shared:
            sims.append((shared, g))
    similar = [g for _, g in sorted(sims, key=lambda sg: (-sg[0], sg[1].name.lower()))[:4]]
    personal = None
    if user:
        with request.app.state.Session() as s:
            last = _last_played(s, user).get(game.key)
            personal = {**(_personal(s, user).get(game.key) or {"plays": 0, "best": None}), "lastPlayedAt": last.isoformat() if last else None}
    return {
        **game.meta(),
        "genres": [{"id": x, "label": labels.get(x, x)} for x in game.genres],
        "featured": is_featured(request, game),
        "stats": {"plays": st["plays"], "players": st["players"], "players30": st["players30"]},
        "isFavorite": game.key in favs,
        "status": status.get(game.key),
        "personal": personal,
        "similar": [_card(request, g, stats, favs, status) for g in similar],
    }


# --- favourites ---------------------------------------------------------------------------------------------------


@router.put("/favorites/{key}", dependencies=[Depends(rate_limit("favorite", 300))])
def add_favorite(key: str, request: Request, user: User = Depends(require_user)):
    game = get_game(request, key)
    with request.app.state.Session() as s:
        if not s.scalar(select(Favorite.id).where(Favorite.user_id == user.id, Favorite.game_key == game.key)):
            s.add(Favorite(user_id=user.id, game_key=game.key))
            try:
                s.commit()
            except IntegrityError:  # a double tap raced itself; it's saved either way
                s.rollback()
    return {"key": game.key, "isFavorite": True}


@router.delete("/favorites/{key}", dependencies=[Depends(rate_limit("favorite", 300))])
def remove_favorite(key: str, request: Request, user: User = Depends(require_user)):
    with request.app.state.Session() as s, s.begin():  # works even for a game that has since been hidden
        for f in s.scalars(select(Favorite).where(Favorite.user_id == user.id, Favorite.game_key == key)):
            s.delete(f)
    return {"key": key, "isFavorite": False}


# --- the player's library -----------------------------------------------------------------------------------------


@router.get("/library", dependencies=[Depends(rate_limit("catalog", 600))])
def library(request: Request, page: int = Query(default=1, ge=1, le=1000), limit: int = Query(default=20, ge=1, le=50), user: User = Depends(require_user)):
    games, stats, favs, status = _context(request, user)
    by_key = {g.key: g for g in games}
    day = today(request)
    with request.app.state.Session() as s:
        last = _last_played(s, user)
        personal = _personal(s, user)
        open_today = set(s.scalars(select(GameSession.game_key).where(GameSession.user_id == user.id, GameSession.day == day, GameSession.done.is_(False))))
        total = s.scalar(select(func.count()).where(Score.user_id == user.id, Score.invalidated_at.is_(None))) or 0
        rows = s.scalars(
            select(Score).where(Score.user_id == user.id, Score.invalidated_at.is_(None))
            .order_by(Score.created_at.desc(), Score.id.desc()).limit(limit).offset((page - 1) * limit)
        ).all()
        history = [
            {"id": r.id, "game": r.game_key, "name": by_key[r.game_key].name if r.game_key in by_key else r.game_key, "playedOn": r.played_on.isoformat(),
             "raw": r.raw, "points": r.points, "verified": r.verified}
            for r in rows
        ]

    def with_personal(g: GameDef) -> dict:
        p = personal.get(g.key, {"plays": 0, "best": None})
        at = last.get(g.key)
        return {**_card(request, g, stats, favs, status), "personal": {**p, "lastPlayedAt": at.isoformat() if at else None}}

    return {
        "continuePlaying": [with_personal(by_key[k]) for k in sorted(open_today) if k in by_key],
        "recentlyPlayed": [with_personal(by_key[k]) for k, _ in sorted(last.items(), key=lambda kv: kv[1], reverse=True) if k in by_key][:12],
        "favorites": [with_personal(g) for g in games if g.key in favs],
        "history": {"items": history, "total": total, "page": page, "pages": max(1, -(-total // limit))},
    }
