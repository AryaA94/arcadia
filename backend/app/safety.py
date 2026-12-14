"""Player safety: blocking people and reporting people or leagues for an admin to review."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .db import Block, Friendship, League, LeagueMember, Report, User
from .deps import rate_limit, require_member
from .social import cancel_between

router = APIRouter(prefix="/api")
REASONS = ("spam", "abuse", "cheating", "inappropriate_name", "other")
MAX_OPEN_REPORTS_PER_USER = 25


def can_see(s, me_id: int, other_id: int) -> bool:
    """Whether `me` already knows `other` exists: a friend, a pending request either way, or someone in a shared league.

    Reporting and blocking are limited to these people, so ids can't be probed by trying numbers.
    """
    friend = s.scalar(select(Friendship.id).where(
        ((Friendship.requester_id == me_id) & (Friendship.addressee_id == other_id))
        | ((Friendship.requester_id == other_id) & (Friendship.addressee_id == me_id))
    ))
    if friend is not None:
        return True
    mine = select(LeagueMember.league_id).where(LeagueMember.user_id == me_id)
    return s.scalar(select(LeagueMember.id).where(LeagueMember.user_id == other_id, LeagueMember.league_id.in_(mine))) is not None


def display_name(u: User) -> str:
    return u.name or u.email.split("@")[0]


# --- blocking -----------------------------------------------------------------------------------


class BlockIn(BaseModel):
    userId: int = Field(ge=1)


@router.get("/blocks")
def list_blocks(request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s:
        rows = s.execute(select(User).join(Block, Block.blocked_id == User.id).where(Block.blocker_id == user.id).order_by(Block.id)).scalars().all()
        return [{"userId": u.id, "name": display_name(u), "picture": u.picture} for u in rows]


@router.post("/blocks", dependencies=[Depends(rate_limit("block", 60))])
def block(body: BlockIn, request: Request, user: User = Depends(require_member)):
    """Stop hearing from someone. Ends any friendship or request between you and stops new requests either way."""
    if body.userId == user.id:
        raise HTTPException(422, "you can't block yourself")
    with request.app.state.Session() as s, s.begin():
        target = s.get(User, body.userId)
        already = target is not None and s.scalar(select(Block.id).where(Block.blocker_id == user.id, Block.blocked_id == target.id)) is not None
        if target is None or target.is_guest or (not already and not can_see(s, user.id, target.id)):
            raise HTTPException(404, "no such player")
        if s.scalar(select(Block.id).where(Block.blocker_id == user.id, Block.blocked_id == target.id)) is None:
            s.add(Block(blocker_id=user.id, blocked_id=target.id))
        for f in s.scalars(select(Friendship).where(
            ((Friendship.requester_id == user.id) & (Friendship.addressee_id == target.id))
            | ((Friendship.requester_id == target.id) & (Friendship.addressee_id == user.id))
        )):
            s.delete(f)
        cancel_between(s, user.id, target.id)
        return {"ok": True}


@router.delete("/blocks/{user_id}")
def unblock(user_id: int, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        row = s.scalar(select(Block).where(Block.blocker_id == user.id, Block.blocked_id == user_id))
        if row is None:
            raise HTTPException(404, "that player isn't blocked")
        s.delete(row)
        return {"ok": True}


# --- reporting ----------------------------------------------------------------------------------


class ReportIn(BaseModel):
    targetType: Literal["user", "league"]
    targetId: int = Field(ge=1)
    reason: Literal["spam", "abuse", "cheating", "inappropriate_name", "other"]
    note: str | None = Field(default=None, max_length=500)


@router.post("/reports", dependencies=[Depends(rate_limit("report", 10))])
def report(body: ReportIn, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        if body.targetType == "user":
            target = s.get(User, body.targetId)
            if target is None or target.is_guest or target.id == user.id or not can_see(s, user.id, target.id):
                raise HTTPException(404, "no such player")
        else:
            lg = s.get(League, body.targetId)
            if lg is None or s.scalar(select(LeagueMember.id).where(LeagueMember.league_id == lg.id, LeagueMember.user_id == user.id)) is None:
                raise HTTPException(404, "no such league")
        same = s.scalar(select(Report).where(
            Report.reporter_id == user.id, Report.target_type == body.targetType, Report.target_id == body.targetId, Report.status == "open"
        ))
        if same is not None:
            return {"ok": True, "duplicate": True}  # already reported and waiting; no second row
        if (s.scalar(select(func.count(Report.id)).where(Report.reporter_id == user.id, Report.status == "open")) or 0) >= MAX_OPEN_REPORTS_PER_USER:
            raise HTTPException(429, "you have a lot of open reports already; they will be looked at in turn")
        note = (body.note or "").strip() or None
        s.add(Report(reporter_id=user.id, target_type=body.targetType, target_id=body.targetId, reason=body.reason, note=note))
        try:
            s.flush()
        except IntegrityError:
            raise HTTPException(409, "try again") from None
        return {"ok": True, "duplicate": False}
