"""Per-game leaderboards.

A game's manifest lists the boards it offers (best score, win rate, streak, average guesses, ...). Every number is
computed here from the stored results, never typed in by a game or an admin. A board is ranked over a period (today,
this week, this month, all time) for everyone or for you and your friends.

Who appears: signed-in players only (guests have no public name), never a suspended account, never an invalidated
score, and never someone you have blocked or who blocked you. A verified game's board uses its verified scores only.
A browser game's board uses what its browser reported, and the page says so.

Ties share a rank (1, 2, 2, 4). Boards that average or take a rate need a minimum number of plays, so one lucky game
can't top them.
"""

from __future__ import annotations

import time
from collections import defaultdict
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import or_, select

from .db import Block, Friendship, Score, User
from .deps import current_user, rate_limit, today
from .games import get_game
from .registry import GameDef

router = APIRouter(prefix="/api")

PERIODS = ("today", "week", "month", "all")
MAX_ROWS = 100_000  # a safety cap on how many results one board reads
# metric: (higher is better, unit)
METRICS = {
    "best": (True, "points"), "total": (True, "points"), "average": (True, "points"), "plays": (True, "plays"),
    "win_rate": (True, "%"), "streak": (True, "days"), "best_streak": (True, "days"), "avg_guesses": (False, "guesses"),
}
NO_PERIOD = ("streak", "best_streak")  # streaks run across days, so they only make sense over all time


def period_start(period: str, day: date) -> date | None:
    if period == "today":
        return day
    if period == "week":
        return day - timedelta(days=day.weekday())
    if period == "month":
        return day.replace(day=1)
    return None


def _won(points: int, details: dict | None) -> bool:
    if isinstance(details, dict) and isinstance(details.get("won"), bool):
        return details["won"]
    return points > 0


def _streaks(days: set[date], today_: date) -> tuple[int, int]:
    """(current, best) run of consecutive days. A run that ended yesterday is still current: today isn't over."""
    if not days:
        return 0, 0
    ordered = sorted(days)
    best = run = 1
    for a, b in zip(ordered, ordered[1:], strict=False):
        run = run + 1 if (b - a).days == 1 else 1
        best = max(best, run)
    cur, d = 0, today_ if today_ in days else today_ - timedelta(days=1)
    while d in days:
        cur += 1
        d -= timedelta(days=1)
    return cur, best


def _value(metric: str, plays: list[tuple], today_: date) -> float | None:
    """One player's number for a metric from their results (played_on, points, details). None when it can't be worked out."""
    pts = [p[1] for p in plays]
    if metric == "best":
        return max(pts)
    if metric == "total":
        return sum(pts)
    if metric == "average":
        return sum(pts) / len(pts)
    if metric == "plays":
        return len(pts)
    wins = [p for p in plays if _won(p[1], p[2])]
    if metric == "win_rate":
        return 100 * len(wins) / len(plays)
    if metric == "avg_guesses":
        g = [p[2]["guesses"] for p in wins if isinstance(p[2], dict) and isinstance(p[2].get("guesses"), int) and not isinstance(p[2]["guesses"], bool)]
        return sum(g) / len(g) if g else None
    cur, best = _streaks({p[0] for p in wins}, today_)
    return cur if metric == "streak" else best


def _compute(request: Request, game: GameDef, board: dict, period: str) -> dict[int, dict]:
    """Everyone's number on this board: {user_id: {value, plays, name, picture}}. Cached briefly; filtered per viewer later."""
    state = request.app.state
    ttl = state.settings.catalog_cache_seconds
    cache = state.__dict__.setdefault("board_cache", {})
    ck = (game.key, board["id"], period)
    hit = cache.get(ck)
    if hit and ttl > 0 and time.monotonic() - hit[0] < ttl:
        return hit[1]
    day = today(request)
    start = None if board["metric"] in NO_PERIOD else period_start(period, day)
    q = (
        select(Score.user_id, Score.played_on, Score.points, Score.details, User.name, User.email, User.picture)
        .join(User, User.id == Score.user_id)
        .where(Score.game_key == game.key, Score.invalidated_at.is_(None), Score.verified.is_(game.verified), User.is_guest.is_(False), User.banned_at.is_(None))
        .order_by(Score.id)
        .limit(MAX_ROWS)
    )
    if start is not None:
        q = q.where(Score.played_on >= start)
    by_user: dict[int, list[tuple]] = defaultdict(list)
    who: dict[int, tuple] = {}
    with state.Session() as s:
        for uid, on, pts, details, name, email, picture in s.execute(q):
            by_user[uid].append((on, pts, details))
            who[uid] = (name or email.split("@")[0], picture)
    out: dict[int, dict] = {}
    for uid, plays in by_user.items():
        if len(plays) < board["minPlays"]:
            continue
        v = _value(board["metric"], plays, day)
        if v is not None:
            out[uid] = {"value": round(v, 2), "plays": len(plays), "name": who[uid][0], "picture": who[uid][1]}
    cache[ck] = (time.monotonic(), out)
    return out


def forget_boards(request: Request) -> None:
    """Drop cached boards (after a score is invalidated or restored, or a player is suspended or deleted)."""
    request.app.state.__dict__["board_cache"] = {}


def rank_rows(values: dict[int, dict], higher: bool, me_id: int | None) -> list[dict]:
    rows = [{"userId": uid, **v} for uid, v in values.items()]
    rows.sort(key=lambda r: ((-r["value"] if higher else r["value"]), -r["plays"], r["name"].lower(), r["userId"]))
    rank, prev = 0, None
    for i, r in enumerate(rows, 1):
        if r["value"] != prev:
            rank, prev = i, r["value"]
        r["rank"], r["isYou"] = rank, r["userId"] == me_id
    return rows


def _board_of(game: GameDef, board_id: str | None) -> dict:
    for b in game.boards:
        if board_id is None or b["id"] == board_id:
            return b
    raise HTTPException(404, "that game has no such leaderboard")


def _hidden_from(s, me_id: int) -> set[int]:
    rows = s.execute(select(Block.blocker_id, Block.blocked_id).where(or_(Block.blocker_id == me_id, Block.blocked_id == me_id))).all()
    return {b if a == me_id else a for a, b in rows}


def _friend_ids(s, me_id: int) -> set[int]:
    rows = s.execute(select(Friendship.requester_id, Friendship.addressee_id).where(
        Friendship.accepted.is_(True), or_(Friendship.requester_id == me_id, Friendship.addressee_id == me_id))).all()
    return {b if a == me_id else a for a, b in rows} | {me_id}


@router.get("/games/{key}/leaderboards", dependencies=[Depends(rate_limit("board", 600))])
def list_boards(key: str, request: Request):
    game = get_game(request, key)
    return {
        "verified": game.verified,
        "note": None if game.verified else "This game runs in your browser and reports its own scores, so Arcadia can't check them.",
        "boards": [{**b, "unit": METRICS[b["metric"]][1], "higherIsBetter": METRICS[b["metric"]][0], "periods": ["all"] if b["metric"] in NO_PERIOD else list(PERIODS)} for b in game.boards],
    }


@router.get("/games/{key}/leaderboard", dependencies=[Depends(rate_limit("board", 600))])
def leaderboard(
    key: str,
    request: Request,
    board: str | None = Query(default=None, max_length=24),
    period: Literal["today", "week", "month", "all"] = "all",
    scope: Literal["everyone", "friends"] = "everyone",
    page: int = Query(default=1, ge=1, le=1000),
    limit: int = Query(default=20, ge=1, le=50),
    user: User | None = Depends(current_user),
):
    game = get_game(request, key)
    b = _board_of(game, board)
    higher, unit = METRICS[b["metric"]]
    if b["metric"] in NO_PERIOD:
        period = "all"
    values = _compute(request, game, b, period)
    me_id = user.id if user and not user.is_guest else None
    if me_id is not None:
        with request.app.state.Session() as s:
            hidden = _hidden_from(s, me_id)
            keep = _friend_ids(s, me_id) if scope == "friends" else None
        values = {u: v for u, v in values.items() if u not in hidden and (keep is None or u in keep)}
    elif scope == "friends":
        values = {}
    rows = rank_rows(values, higher, me_id)
    total = len(rows)
    you = next((r for r in rows if r["isYou"]), None)
    chunk = rows[(page - 1) * limit : page * limit]
    return {
        "game": game.key, "board": {**b, "unit": unit, "higherIsBetter": higher}, "period": period, "scope": scope, "verified": game.verified,
        "items": [{k: r[k] for k in ("rank", "userId", "name", "picture", "value", "plays", "isYou")} for r in chunk],
        "total": total, "page": page, "pages": max(1, -(-total // limit)),
        "you": {k: you[k] for k in ("rank", "value", "plays")} if you else None,
        "signedIn": me_id is not None,
    }
