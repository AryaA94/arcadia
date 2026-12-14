"""The administrator area. Every route here checks the caller on the server; hiding a page in the browser is only cosmetic.

Reading is open to any admin. Actions that change other people's accounts or scores need a recent sign-in as well
(`require_fresh_admin`) and write an audit row in the same transaction.
"""

from __future__ import annotations

import functools
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select

from .audit import audit
from .db import AuditLog, Favorite, GameOverride, Launch, LoginSession, Report, Score, User
from .deps import is_admin, rate_limit, require_admin, require_fresh_admin
from .leaderboards import forget_boards
from .overrides import forget_overrides, is_featured, load_overrides
from .progress import sync_progress

router = APIRouter(prefix="/api/admin", dependencies=[Depends(rate_limit("admin", 600))])


def clears_boards(fn):
    """After the action has committed, drop cached leaderboards so the change shows at once."""

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        out = fn(*args, **kwargs)
        forget_boards(kwargs["request"])
        return out

    return wrapper


def page_args(page: int, limit: int) -> tuple[int, int]:
    return max(1, page), max(1, min(limit, 100))


def paged(s, query, count_query, page: int, limit: int, row) -> dict:
    page, limit = page_args(page, limit)
    total = s.scalar(count_query) or 0
    rows = s.execute(query.limit(limit).offset((page - 1) * limit)).all()
    return {"items": [row(*r) if isinstance(r, tuple) or hasattr(r, "_mapping") else row(r) for r in rows], "total": total, "page": page, "pages": max(1, -(-total // limit))}


def name_of(u: User | None) -> str | None:
    return None if u is None else (u.name or u.email.split("@")[0])


@router.get("/overview")
def overview(request: Request, admin: User = Depends(require_admin)):
    today = datetime.now(UTC).date()
    with request.app.state.Session() as s:
        return {
            "users": s.scalar(select(func.count(User.id)).where(User.is_guest.is_(False))) or 0,
            "guests": s.scalar(select(func.count(User.id)).where(User.is_guest.is_(True))) or 0,
            "suspended": s.scalar(select(func.count(User.id)).where(User.banned_at.is_not(None))) or 0,
            "scoresLast7Days": s.scalar(select(func.count(Score.id)).where(Score.played_on >= today - timedelta(days=7))) or 0,
            "invalidatedScores": s.scalar(select(func.count(Score.id)).where(Score.invalidated_at.is_not(None))) or 0,
            "openReports": s.scalar(select(func.count(Report.id)).where(Report.status == "open")) or 0,
        }


# --- users --------------------------------------------------------------------------------------


@router.get("/users")
def list_users(request: Request, q: str = Query(default="", max_length=60), page: int = 1, limit: int = 25, admin: User = Depends(require_admin)):
    settings = request.app.state.settings
    with request.app.state.Session() as s:
        cond = [User.is_guest.is_(False)]
        term = (q or "").strip()
        if term:
            like = f"%{term.lower().replace('%', '').replace('_', '')}%"
            cond.append(or_(func.lower(User.name).like(like), func.lower(User.email).like(like)))
        query = select(User).where(*cond).order_by(User.id.desc())
        return paged(s, query, select(func.count(User.id)).where(*cond), page, limit, lambda u: {
            "id": u.id, "name": name_of(u), "email": u.email, "isAdmin": is_admin(u, settings), "suspended": u.banned_at is not None,
            "banReason": u.ban_reason, "joined": u.created_at.isoformat(), "lastSeen": u.last_login_at.isoformat(),
        })


class BanIn(BaseModel):
    reason: str = Field(min_length=3, max_length=200)


@router.post("/users/{user_id}/ban", dependencies=[Depends(rate_limit("admin-write", 120))])
@clears_boards
def ban(user_id: int, body: BanIn, request: Request, admin: User = Depends(require_fresh_admin)):
    settings = request.app.state.settings
    with request.app.state.Session() as s, s.begin():
        target = s.get(User, user_id)
        if target is None:
            raise HTTPException(404, "no such user")
        if target.id == admin.id or is_admin(target, settings):
            raise HTTPException(403, "administrators can't be suspended from here")
        if target.banned_at is None:
            target.banned_at, target.ban_reason = datetime.now(UTC), body.reason.strip()
        audit(s, admin, "user.ban", "user", target.id, reason=body.reason.strip())
        return {"ok": True}


@router.post("/users/{user_id}/unban", dependencies=[Depends(rate_limit("admin-write", 120))])
@clears_boards
def unban(user_id: int, request: Request, admin: User = Depends(require_fresh_admin)):
    with request.app.state.Session() as s, s.begin():
        target = s.get(User, user_id)
        if target is None:
            raise HTTPException(404, "no such user")
        target.banned_at, target.ban_reason = None, None
        audit(s, admin, "user.unban", "user", target.id)
        return {"ok": True}


@router.post("/users/{user_id}/sign-out", dependencies=[Depends(rate_limit("admin-write", 120))])
def sign_out_user(user_id: int, request: Request, admin: User = Depends(require_fresh_admin)):
    """End every login a player has (for example after they report a stolen device)."""
    with request.app.state.Session() as s, s.begin():
        if s.get(User, user_id) is None:
            raise HTTPException(404, "no such user")
        n = 0
        for row in s.scalars(select(LoginSession).where(LoginSession.user_id == user_id)):
            s.delete(row)
            n += 1
        audit(s, admin, "user.sign_out_all", "user", user_id, sessions=n)
        return {"ok": True, "sessions": n}


# --- reports ------------------------------------------------------------------------------------


@router.get("/reports")
def list_reports(request: Request, status: Literal["open", "actioned", "dismissed", "all"] = "open", page: int = 1, limit: int = 25, admin: User = Depends(require_admin)):
    with request.app.state.Session() as s:
        cond = [] if status == "all" else [Report.status == status]
        query = select(Report).where(*cond).order_by(Report.created_at.desc(), Report.id.desc())

        def row(r: Report) -> dict:
            if r.target_type == "user":
                t = s.get(User, r.target_id)
                target = {"name": name_of(t), "suspended": bool(t and t.banned_at)}
            else:
                from .db import League
                lg = s.get(League, r.target_id)
                target = {"name": lg.name if lg else None}
            reporter = s.get(User, r.reporter_id) if r.reporter_id else None
            return {"id": r.id, "targetType": r.target_type, "targetId": r.target_id, "target": target, "reason": r.reason, "note": r.note, "status": r.status,
                    "reporter": name_of(reporter), "created": r.created_at.isoformat(), "handlerNote": r.handler_note}

        return paged(s, query, select(func.count(Report.id)).where(*cond), page, limit, row)


class ResolveIn(BaseModel):
    status: Literal["actioned", "dismissed"]
    note: str | None = Field(default=None, max_length=300)


@router.post("/reports/{report_id}/resolve", dependencies=[Depends(rate_limit("admin-write", 120))])
def resolve_report(report_id: int, body: ResolveIn, request: Request, admin: User = Depends(require_admin)):
    with request.app.state.Session() as s, s.begin():
        r = s.get(Report, report_id)
        if r is None:
            raise HTTPException(404, "no such report")
        if r.status != "open":
            raise HTTPException(409, "that report was already handled")
        r.status, r.handled_by, r.handled_at, r.handler_note = body.status, admin.id, datetime.now(UTC), (body.note or None)
        audit(s, admin, "report.resolve", "report", r.id, status=body.status)
        return {"ok": True}


# --- scores -------------------------------------------------------------------------------------


@router.get("/scores")
def list_scores(request: Request, userId: int | None = None, game: str | None = None, page: int = 1, limit: int = 25, admin: User = Depends(require_admin)):
    with request.app.state.Session() as s:
        cond = []
        if userId is not None:
            cond.append(Score.user_id == userId)
        if game:
            cond.append(Score.game_key == game[:64])
        query = select(Score, User).join(User, User.id == Score.user_id).where(*cond).order_by(Score.id.desc())
        return paged(s, query, select(func.count(Score.id)).where(*cond), page, limit, lambda sc, u: {
            "id": sc.id, "userId": u.id, "player": name_of(u), "game": sc.game_key, "playedOn": sc.played_on.isoformat(), "raw": sc.raw,
            "points": sc.points, "verified": sc.verified, "invalidated": sc.invalidated_at is not None, "invalidatedReason": sc.invalidated_reason,
        })


class InvalidateIn(BaseModel):
    reason: str = Field(min_length=3, max_length=200)


@router.post("/scores/{score_id}/invalidate", dependencies=[Depends(rate_limit("admin-write", 120))])
@clears_boards
def invalidate_score(score_id: int, body: InvalidateIn, request: Request, admin: User = Depends(require_fresh_admin)):
    """Take a score out of every total and leaderboard. The row stays, so that play can't be submitted again."""
    with request.app.state.Session() as s, s.begin():
        sc = s.get(Score, score_id)
        if sc is None:
            raise HTTPException(404, "no such score")
        if sc.invalidated_at is None:
            sc.invalidated_at, sc.invalidated_reason = datetime.now(UTC), body.reason.strip()
        s.flush()
        sync_progress(s, sc.user_id, request)  # the XP and any achievement that depended on this score go with it
        audit(s, admin, "score.invalidate", "score", sc.id, game=sc.game_key, user=sc.user_id, reason=body.reason.strip())
        return {"ok": True}


@router.post("/scores/{score_id}/restore", dependencies=[Depends(rate_limit("admin-write", 120))])
@clears_boards
def restore_score(score_id: int, request: Request, admin: User = Depends(require_fresh_admin)):
    with request.app.state.Session() as s, s.begin():
        sc = s.get(Score, score_id)
        if sc is None:
            raise HTTPException(404, "no such score")
        sc.invalidated_at, sc.invalidated_reason = None, None
        s.flush()
        sync_progress(s, sc.user_id, request)
        audit(s, admin, "score.restore", "score", sc.id, game=sc.game_key, user=sc.user_id)
        return {"ok": True}


# --- audit log ----------------------------------------------------------------------------------


@router.get("/audit")
def list_audit(request: Request, action: str | None = None, page: int = 1, limit: int = 50, admin: User = Depends(require_admin)):
    with request.app.state.Session() as s:
        cond = [AuditLog.action == action[:48]] if action else []
        query = select(AuditLog).where(*cond).order_by(AuditLog.id.desc())

        def row(a: AuditLog) -> dict:
            actor = s.get(User, a.actor_id) if a.actor_id else None
            return {"id": a.id, "at": a.at.isoformat(), "actor": name_of(actor), "actorId": a.actor_id, "action": a.action,
                    "targetType": a.target_type, "targetId": a.target_id, "details": a.details}

        return paged(s, query, select(func.count(AuditLog.id)).where(*cond), page, limit, row)



# --- games ----------------------------------------------------------------------------------------------------------


@router.get("/games")
def admin_games(request: Request, admin: User = Depends(require_admin)):
    """Every game in the registry (hidden ones too) with what an admin can switch and how much it is played."""
    now = datetime.now(UTC)
    overrides = load_overrides(request)
    with request.app.state.Session() as s:
        def counts(model, col, days=None):
            q = select(model.game_key, func.count())
            if model is Score:
                q = q.where(Score.invalidated_at.is_(None))
            if days:
                q = q.where(col >= now - timedelta(days=days))
            return dict(s.execute(q.group_by(model.game_key)).all())

        plays, plays7, plays30 = counts(Score, Score.created_at), counts(Score, Score.created_at, 7), counts(Score, Score.created_at, 30)
        launches, favorites = counts(Launch, Launch.at, 30), counts(Favorite, Favorite.created_at)
        players = dict(s.execute(select(Score.game_key, func.count(func.distinct(Score.user_id))).where(Score.invalidated_at.is_(None)).group_by(Score.game_key)).all())
    items = []
    for g in request.app.state.registry.all():
        o = overrides.get(g.key)
        items.append({
            "key": g.key, "name": g.name, "type": g.type, "cadence": g.cadence, "verified": g.verified,
            "enabled": o is None or o.enabled, "featured": is_featured(request, g), "featuredOverride": None if o is None else o.featured,
            "manifestFeatured": g.featured,
            "plays": plays.get(g.key, 0), "plays7": plays7.get(g.key, 0), "plays30": plays30.get(g.key, 0), "players": players.get(g.key, 0),
            "launches30": launches.get(g.key, 0), "favorites": favorites.get(g.key, 0),
        })
    return {"items": items, "errors": request.app.state.registry.errors}


class GamePatch(BaseModel):
    enabled: bool | None = None
    featured: bool | None = None
    clearFeatured: bool = False  # go back to what the game's manifest says


@router.patch("/games/{key}")
def patch_game(key: str, body: GamePatch, request: Request, admin: User = Depends(require_admin)):
    game = request.app.state.registry.get(key)
    if game is None:
        raise HTTPException(404, "no such game")
    if body.enabled is None and body.featured is None and not body.clearFeatured:
        raise HTTPException(422, "nothing to change")
    with request.app.state.Session() as s, s.begin():
        o = s.get(GameOverride, key)
        if o is None:
            o = GameOverride(game_key=key, enabled=True, featured=None)
            s.add(o)
        changes = {}
        if body.enabled is not None and body.enabled != o.enabled:
            o.enabled = body.enabled
            changes["enabled"] = body.enabled
        if body.clearFeatured and o.featured is not None:
            o.featured = None
            changes["featured"] = "manifest"
        elif body.featured is not None and body.featured != o.featured:
            o.featured = body.featured
            changes["featured"] = body.featured
        o.updated_at, o.updated_by = datetime.now(UTC), admin.id
        if changes:
            audit(s, admin, "game.update", "game", None, game=key, **changes)
    forget_overrides(request)
    return {"key": key, "enabled": o.enabled, "featured": is_featured(request, game)}
