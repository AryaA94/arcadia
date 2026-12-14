"""XP, levels and achievements.

Everything here is awarded by this server's own code, reacting to verified results already stored in the database:
no endpoint accepts "grant me an achievement", and a browser game's unverified scores earn nothing. Progress is
*derived*: `sync_progress` looks at a player's valid verified results and makes their XP grants and achievements match,
so running it again changes nothing, and a score an admin invalidates takes its XP and any achievement that depended
on it away at the next sync (which invalidation triggers).

XP: every verified play is worth 10 + points // 5 (10 to 30). An achievement adds its own XP once.
Levels: level L starts at 50 * L * (L - 1) XP (level 2 at 100, level 3 at 300, level 4 at 600).
"""

from __future__ import annotations

import math
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select

from .db import Score, User, UserAchievement, XpEvent
from .deps import current_user, rate_limit, require_user
from .games import get_game
from .overrides import enabled_games
from .social import notify

router = APIRouter(prefix="/api")

GLOBAL_ACHIEVEMENTS = (
    {"id": "first-steps", "name": "First steps", "description": "Finish a verified game.", "xp": 20, "rule": {"type": "plays_at_least", "value": 1}},
    {"id": "regular", "name": "Regular", "description": "Finish five verified games.", "xp": 30, "rule": {"type": "plays_at_least", "value": 5}},
    {"id": "explorer", "name": "Explorer", "description": "Finish verified games in two different titles.", "xp": 30, "rule": {"type": "games_at_least", "value": 2}},
    {"id": "perfect", "name": "Perfect", "description": "Earn 100 points in any verified game.", "xp": 40, "rule": {"type": "perfect", "value": 100}},
    {"id": "week-long", "name": "Week-long", "description": "Play a verified game seven days in a row.", "xp": 50, "rule": {"type": "streak_days_at_least", "value": 7}},
)


def xp_for(points: int) -> int:
    return 10 + max(0, min(100, points)) // 5


def level_for(xp: int) -> dict:
    level = int((1 + math.sqrt(1 + 4 * max(0, xp) / 50)) // 2)
    start, nxt = 50 * level * (level - 1), 50 * (level + 1) * level
    return {"level": level, "levelStartXp": start, "nextLevelXp": nxt}


def _longest_run(days: set[date]) -> int:
    best = run = 0
    prev: date | None = None
    for d in sorted(days):
        run = run + 1 if prev is not None and d - prev == timedelta(days=1) else 1
        best, prev = max(best, run), d
    return best


def _holds(rule: dict, plays: list[tuple[str, date, int]]) -> bool:
    """Whether a rule is satisfied by these plays: (game_key, played_on, points)."""
    t, v = rule["type"], rule["value"]
    if t == "plays_at_least":
        return len(plays) >= v
    if t == "score_at_least":
        return any(p[2] >= v for p in plays)
    if t == "perfect":
        return any(p[2] >= 100 for p in plays)
    if t == "days_played_at_least":
        return len({p[1] for p in plays}) >= v
    if t == "streak_days_at_least":
        return _longest_run({p[1] for p in plays}) >= v
    if t == "games_at_least":
        return len({p[0] for p in plays}) >= v
    return False


def definitions(request: Request) -> list[dict]:
    """Every achievement that can be earned: the platform's, and each game's from its manifest."""
    out = [{**a, "uid": f"global:{a['id']}", "game": None, "gameName": None} for a in GLOBAL_ACHIEVEMENTS]
    for g in request.app.state.registry.all():
        out += [{**a, "uid": f"{g.key}:{a['id']}", "game": g.key, "gameName": g.name} for a in g.achievements]
    return out


def sync_progress(s, user_id: int, request: Request) -> dict:
    """Bring a player's XP grants and achievements in line with their valid verified results. Returns what changed."""
    user = s.get(User, user_id)
    if user is None or user.is_guest:
        return {"xp": 0, "unlocked": [], "revoked": []}  # guests earn nothing until they sign in, then everything counts
    rows = s.execute(select(Score.id, Score.game_key, Score.played_on, Score.points).where(
        Score.user_id == user_id, Score.verified.is_(True), Score.invalidated_at.is_(None)).order_by(Score.id)).all()
    valid = {r[0] for r in rows}
    events = {e.ref: e for e in s.scalars(select(XpEvent).where(XpEvent.user_id == user_id))}
    gained = 0
    for sid, _game, _day, points in rows:
        if f"score:{sid}" not in events:
            s.add(XpEvent(user_id=user_id, ref=f"score:{sid}", score_id=sid, amount=xp_for(points)))
            gained += xp_for(points)
    held = {a.achievement_id: a for a in s.scalars(select(UserAchievement).where(UserAchievement.user_id == user_id))}
    unlocked, revoked = [], []
    for d in definitions(request):
        scope = [(g, day, pts) for _sid, g, day, pts in rows if d["game"] is None or g == d["game"]]
        ok = _holds(d["rule"], scope)
        if ok and d["uid"] not in held:
            s.add(UserAchievement(user_id=user_id, achievement_id=d["uid"]))
            if d["xp"] and f"ach:{d['uid']}" not in events:
                s.add(XpEvent(user_id=user_id, ref=f"ach:{d['uid']}", amount=d["xp"]))
                gained += d["xp"]
            notify(s, user_id, "achievement", achievement=d["name"], game=d["gameName"], xp=d["xp"])
            unlocked.append({"id": d["uid"], "name": d["name"], "description": d["description"], "xp": d["xp"], "game": d["gameName"]})
        elif not ok and d["uid"] in held:
            s.delete(held[d["uid"]])
            if f"ach:{d['uid']}" in events:
                s.delete(events[f"ach:{d['uid']}"])
            revoked.append(d["uid"])
    # An invalidated score no longer earns XP: drop grants whose score is gone from the valid set.
    for e in events.values():
        if e.score_id is not None and e.score_id not in valid:
            s.delete(e)
    s.flush()
    return {"xp": gained, "unlocked": unlocked, "revoked": revoked}


def total_xp(s, user_id: int) -> int:
    return int(s.scalar(select(func.coalesce(func.sum(XpEvent.amount), 0)).where(XpEvent.user_id == user_id)) or 0)


@router.get("/me/progress", dependencies=[Depends(rate_limit("progress", 300))])
def my_progress(request: Request, user: User = Depends(require_user)):
    if user.is_guest:
        return {"eligible": False, "xp": 0, "level": 1, "levelStartXp": 0, "nextLevelXp": 100, "achievements": [], "earned": 0, "total": 0}
    visible = {g.key for g in enabled_games(request)}
    with request.app.state.Session() as s, s.begin():
        sync_progress(s, user.id, request)  # self-healing: also catches anything that predates this feature
        xp = total_xp(s, user.id)
        held = {a.achievement_id: a.earned_at for a in s.scalars(select(UserAchievement).where(UserAchievement.user_id == user.id))}
    items = []
    for d in definitions(request):
        if d["game"] is not None and d["game"] not in visible:
            continue
        at = held.get(d["uid"])
        items.append({"id": d["uid"], "name": d["name"], "description": d["description"], "xp": d["xp"], "game": d["game"], "gameName": d["gameName"],
                      "earned": at is not None, "earnedAt": at.isoformat() if at else None})
    return {"eligible": True, "xp": xp, **level_for(xp), "achievements": items, "earned": sum(1 for i in items if i["earned"]), "total": len(items)}


@router.get("/games/{key}/achievements", dependencies=[Depends(rate_limit("progress", 300))])
def game_achievements(key: str, request: Request, user: User | None = Depends(current_user)):
    game = get_game(request, key)
    with request.app.state.Session() as s:
        players = s.scalar(select(func.count(func.distinct(Score.user_id))).join(User, User.id == Score.user_id).where(
            Score.game_key == game.key, Score.verified.is_(True), Score.invalidated_at.is_(None), User.is_guest.is_(False))) or 0
        counts = dict(s.execute(select(UserAchievement.achievement_id, func.count()).where(
            UserAchievement.achievement_id.like(f"{game.key}:%")).group_by(UserAchievement.achievement_id)).all())
        mine = set(s.scalars(select(UserAchievement.achievement_id).where(UserAchievement.user_id == user.id))) if user and not user.is_guest else set()
    return {"players": players, "achievements": [
        {"id": f"{game.key}:{a['id']}", "name": a["name"], "description": a["description"], "xp": a["xp"],
         "earned": f"{game.key}:{a['id']}" in mine, "earnedBy": counts.get(f"{game.key}:{a['id']}", 0)}
        for a in game.achievements]}
