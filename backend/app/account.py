"""A player's control over their own data: a download of everything held about them, and account deletion."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import delete, select, update

from .audit import audit
from .db import (
    ArcadeRun,
    AuditLog,
    Block,
    Challenge,
    Favorite,
    Friendship,
    GameOverride,
    GameSession,
    ImportedStats,
    Launch,
    League,
    LeagueMember,
    LoginSession,
    Notification,
    PlaySession,
    Report,
    Score,
    User,
    UserAchievement,
    XpEvent,
)
from .deps import COOKIE, check_origin, rate_limit, session_user
from .leaderboards import forget_boards

router = APIRouter(prefix="/api/me")


def own_account(request: Request) -> User:
    """The signed-in player, even if suspended: a suspended player can still download their data and delete their account."""
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        check_origin(request)
    user = session_user(request)
    if user is None:
        raise HTTPException(401, "sign in first")
    return user


def _iso(v) -> str | None:
    return v.isoformat() if v is not None else None


@router.get("/export", dependencies=[Depends(rate_limit("export", 10))])
def export_my_data(request: Request, user: User = Depends(own_account)):
    """Everything stored about the signed-in player, as JSON. Other people appear by display name only."""
    with request.app.state.Session() as s:
        def name_of(uid: int) -> str:
            u = s.get(User, uid)
            return (u.name or "player") if u else "deleted player"

        leagues = s.execute(select(League.name, LeagueMember.joined_at).join(LeagueMember, LeagueMember.league_id == League.id).where(LeagueMember.user_id == user.id)).all()
        friends = s.scalars(select(Friendship).where((Friendship.requester_id == user.id) | (Friendship.addressee_id == user.id))).all()
        return {
            "exportedAt": datetime.now(UTC).isoformat(),
            "account": {"id": user.id, "name": user.name, "email": None if user.is_guest else user.email, "isGuest": user.is_guest, "friendCode": user.friend_code, "createdAt": _iso(user.created_at), "lastLoginAt": _iso(user.last_login_at)},
            "scores": [
                {"game": r.game_key, "playedOn": r.played_on.isoformat(), "raw": r.raw, "points": r.points, "verified": r.verified, "invalidated": r.invalidated_at is not None}
                for r in s.scalars(select(Score).where(Score.user_id == user.id).order_by(Score.id))
            ],
            "arcadeRuns": [{"game": r.game_key, "startedAt": _iso(r.created_at), "submitted": r.used} for r in s.scalars(select(ArcadeRun).where(ArcadeRun.user_id == user.id))],
            "dailyGames": [{"game": r.game_key, "day": r.day.isoformat(), "finished": r.done} for r in s.scalars(select(GameSession).where(GameSession.user_id == user.id))],
            "leagues": [{"name": n, "joinedAt": _iso(j)} for n, j in leagues],
            "friends": [
                {"name": name_of(f.addressee_id if f.requester_id == user.id else f.requester_id), "accepted": f.accepted, "since": _iso(f.created_at)} for f in friends
            ],
            "blocked": [{"name": name_of(b.blocked_id), "since": _iso(b.created_at)} for b in s.scalars(select(Block).where(Block.blocker_id == user.id))],
            "reportsFiled": [{"about": r.target_type, "reason": r.reason, "note": r.note, "status": r.status, "at": _iso(r.created_at)} for r in s.scalars(select(Report).where(Report.reporter_id == user.id))],
            "favorites": [{"game": f.game_key, "since": _iso(f.created_at)} for f in s.scalars(select(Favorite).where(Favorite.user_id == user.id))],
            "opens": [{"game": launch.game_key, "at": _iso(launch.at)} for launch in s.scalars(select(Launch).where(Launch.user_id == user.id).order_by(Launch.id))],
            "xp": [{"ref": e.ref, "amount": e.amount, "at": _iso(e.created_at)} for e in s.scalars(select(XpEvent).where(XpEvent.user_id == user.id).order_by(XpEvent.id))],
            "achievements": [{"id": x.achievement_id, "earnedAt": _iso(x.earned_at)} for x in s.scalars(select(UserAchievement).where(UserAchievement.user_id == user.id))],
            "notifications": [{"kind": n.kind, "data": n.data, "at": _iso(n.created_at), "read": n.read_at is not None} for n in s.scalars(select(Notification).where(Notification.user_id == user.id).order_by(Notification.id))],
            "challenges": [
                {"game": c.game_key, "day": c.day.isoformat(), "status": c.status, "against": name_of(c.challenged_id if c.challenger_id == user.id else c.challenger_id), "yourPoints": c.challenger_points if c.challenger_id == user.id else c.challenged_points}
                for c in s.scalars(select(Challenge).where((Challenge.challenger_id == user.id) | (Challenge.challenged_id == user.id)).order_by(Challenge.id))
            ],
            "shareActivity": user.share_activity,
            "importedStats": next(iter(s.scalars(select(ImportedStats.payload).where(ImportedStats.user_id == user.id))), None),
        }


class DeleteIn(BaseModel):
    confirm: str


def delete_account(s, user: User, record: bool = True) -> None:
    """Remove a player and everything that points at them, in one transaction.

    Leagues they own pass to the longest-standing other member, or disappear if nobody else is in them. Reports they
    filed stay for the moderators with the reporter emptied; reports about them, and their friendships and blocks, go.
    Audit entries keep only the player's number.
    """
    uid = user.id
    for lg in s.scalars(select(League).where(League.owner_id == uid)):
        heir = s.scalar(select(LeagueMember).where(LeagueMember.league_id == lg.id, LeagueMember.user_id != uid).order_by(LeagueMember.id))
        if heir is None:
            s.execute(delete(LeagueMember).where(LeagueMember.league_id == lg.id))
            s.delete(lg)
        else:
            lg.owner_id = heir.user_id
    s.flush()
    s.execute(delete(LeagueMember).where(LeagueMember.user_id == uid))
    s.execute(delete(Friendship).where((Friendship.requester_id == uid) | (Friendship.addressee_id == uid)))
    s.execute(delete(Block).where((Block.blocker_id == uid) | (Block.blocked_id == uid)))
    s.execute(delete(Report).where(Report.target_type == "user", Report.target_id == uid))
    s.execute(update(Report).where(Report.reporter_id == uid).values(reporter_id=None))
    s.execute(update(Report).where(Report.handled_by == uid).values(handled_by=None))
    s.execute(update(AuditLog).where(AuditLog.actor_id == uid).values(actor_id=None))
    s.execute(update(GameOverride).where(GameOverride.updated_by == uid).values(updated_by=None))
    s.execute(update(Challenge).where(Challenge.winner_id == uid).values(winner_id=None))
    s.execute(delete(Challenge).where((Challenge.challenger_id == uid) | (Challenge.challenged_id == uid)))
    s.execute(delete(Notification).where(Notification.actor_id == uid))  # what they caused leaves other people's inboxes too
    for model in (Notification, XpEvent, UserAchievement, Favorite, Launch, PlaySession, ImportedStats, Score, ArcadeRun, GameSession, LoginSession):
        s.execute(delete(model).where(model.user_id == uid))
    s.delete(user)
    if record:
        audit(s, None, "account.delete", "user", uid)


@router.post("/delete", dependencies=[Depends(rate_limit("delete-account", 5))])
def delete_me(body: DeleteIn, request: Request, response: Response, user: User = Depends(own_account)):
    """Permanently delete the signed-in account. The body must say exactly DELETE, so a stray click can't do it."""
    if body.confirm != "DELETE":
        raise HTTPException(422, "type DELETE to confirm")
    with request.app.state.Session() as s, s.begin():
        me = s.get(User, user.id)
        delete_account(s, me)
    forget_boards(request)
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}
