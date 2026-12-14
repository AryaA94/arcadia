"""Leagues and friends. League points come from verified scores only, converted to 0-100."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .db import Block, Friendship, League, LeagueMember, Score, User, new_code
from .deps import rate_limit, require_member, today
from .social import cancel_between, display, notify

router = APIRouter(prefix="/api")
Period = Literal["today", "week", "all"]
MAX_LEAGUES_PER_USER = 20


def period_start(period: str, day: date) -> date | None:
    if period == "today":
        return day
    if period == "week":
        return day - timedelta(days=day.weekday())  # this week, from Monday
    return None


def totals(s, user_ids: Iterable[int], start: date | None, end: date | None = None) -> dict[int, dict]:
    """Per user: total points and number of results, counting each game's best verified score once per day.

    Unverified and invalidated scores are excluded here, in the query, so no page can show them by accident.
    """
    ids = list(user_ids)
    if not ids:
        return {}
    q = select(Score.user_id, Score.game_key, Score.played_on, func.max(Score.points).label("best")).where(
        Score.verified.is_(True), Score.invalidated_at.is_(None), Score.user_id.in_(ids)
    )
    if start is not None:
        q = q.where(Score.played_on >= start)
    if end is not None:
        q = q.where(Score.played_on <= end)
    best = q.group_by(Score.user_id, Score.game_key, Score.played_on).subquery()
    rows = s.execute(select(best.c.user_id, func.sum(best.c.best), func.count()).group_by(best.c.user_id)).all()
    out = {uid: {"points": 0, "plays": 0} for uid in ids}
    for uid, pts, n in rows:
        out[uid] = {"points": int(pts or 0), "plays": int(n)}
    return out


def standings(s, members: list[User], start: date | None, end: date | None = None, me_id: int | None = None) -> list[dict]:
    t = totals(s, [m.id for m in members], start, end)
    rows = [
        {"userId": m.id, "name": m.name or m.email.split("@")[0], "picture": m.picture, "points": t[m.id]["points"], "plays": t[m.id]["plays"], "isYou": m.id == me_id}
        for m in members
    ]
    rows.sort(key=lambda r: (-r["points"], r["name"].lower()))
    rank, prev = 0, None
    for i, r in enumerate(rows, 1):
        if r["points"] != prev:
            rank, prev = i, r["points"]
        r["rank"] = rank
    return rows


# --- leagues ----------------------------------------------------------------------------


class LeagueIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class JoinIn(BaseModel):
    code: str = Field(min_length=4, max_length=8)


def _member_of(s, league_id: int, user_id: int) -> bool:
    return s.scalar(select(LeagueMember.id).where(LeagueMember.league_id == league_id, LeagueMember.user_id == user_id)) is not None


@router.get("/leagues")
def my_leagues(request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s:
        rows = s.execute(
            select(League, func.count(LeagueMember.id))
            .join(LeagueMember, LeagueMember.league_id == League.id)
            .where(League.id.in_(select(LeagueMember.league_id).where(LeagueMember.user_id == user.id)))
            .group_by(League.id)
            .order_by(League.created_at)
        ).all()
        return [{"id": lg.id, "name": lg.name, "code": lg.code, "members": n, "isOwner": lg.owner_id == user.id} for lg, n in rows]


@router.post("/leagues", dependencies=[Depends(rate_limit("league-create", 10))])
def create_league(body: LeagueIn, request: Request, user: User = Depends(require_member)):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "give the league a name")
    with request.app.state.Session() as s, s.begin():
        if s.scalar(select(func.count(LeagueMember.id)).where(LeagueMember.user_id == user.id)) >= MAX_LEAGUES_PER_USER:
            raise HTTPException(409, f"you're in {MAX_LEAGUES_PER_USER} leagues already")
        for _ in range(5):
            lg = League(name=name, owner_id=user.id, code=new_code())
            s.add(lg)
            try:
                s.flush()
                break
            except IntegrityError:  # the random code collided; try another
                s.rollback()
        s.add(LeagueMember(league_id=lg.id, user_id=user.id))
        return {"id": lg.id, "name": lg.name, "code": lg.code}


@router.post("/leagues/join", dependencies=[Depends(rate_limit("league-join", 15, 600))])
def join_league(body: JoinIn, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        lg = s.scalar(select(League).where(League.code == body.code.strip().upper()))
        if lg is None:
            raise HTTPException(404, "no league has that code")
        if not _member_of(s, lg.id, user.id):
            s.add(LeagueMember(league_id=lg.id, user_id=user.id))
        return {"id": lg.id, "name": lg.name}


@router.get("/leagues/{league_id}")
def league_detail(league_id: int, request: Request, period: Period = "week", user: User = Depends(require_member)):
    with request.app.state.Session() as s:
        lg = s.get(League, league_id)
        if lg is None or not _member_of(s, lg.id, user.id):
            raise HTTPException(404, "no such league")  # same answer for "not yours" so ids can't be probed
        members = list(s.scalars(select(User).join(LeagueMember, LeagueMember.user_id == User.id).where(LeagueMember.league_id == lg.id)))
        day = today(request)
        start = period_start(period, day)
        return {
            "id": lg.id, "name": lg.name, "code": lg.code, "isOwner": lg.owner_id == user.id, "period": period,
            "since": start.isoformat() if start else None,
            "standings": standings(s, members, start, me_id=user.id),
        }


@router.post("/leagues/{league_id}/leave")
def leave_league(league_id: int, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        m = s.scalar(select(LeagueMember).where(LeagueMember.league_id == league_id, LeagueMember.user_id == user.id))
        if m is None:
            raise HTTPException(404, "no such league")
        s.delete(m)
        remaining = s.scalars(select(LeagueMember).where(LeagueMember.league_id == league_id, LeagueMember.id != m.id).order_by(LeagueMember.joined_at)).all()
        lg = s.get(League, league_id)
        if not remaining:
            s.delete(lg)
        elif lg.owner_id == user.id:
            lg.owner_id = remaining[0].user_id  # the longest-standing member takes over
        return {"ok": True}


# --- friends ---------------------------------------------------------------------------------


class FriendIn(BaseModel):
    code: str = Field(min_length=4, max_length=8)


def _person(u: User, **extra) -> dict:
    return {"userId": u.id, "name": u.name or u.email.split("@")[0], "picture": u.picture, **extra}


@router.get("/friends")
def friends(request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s:
        rows = s.scalars(select(Friendship).where((Friendship.requester_id == user.id) | (Friendship.addressee_id == user.id))).all()
        other = {f.id: s.get(User, f.addressee_id if f.requester_id == user.id else f.requester_id) for f in rows}
        accepted = [f for f in rows if f.accepted]
        t = totals(s, [other[f.id].id for f in accepted], today(request), today(request))
        return {
            "code": user.friend_code,
            "friends": [_person(other[f.id], friendshipId=f.id, todayPoints=t[other[f.id].id]["points"], todayPlays=t[other[f.id].id]["plays"]) for f in accepted],
            "incoming": [_person(other[f.id], friendshipId=f.id) for f in rows if not f.accepted and f.addressee_id == user.id],
            "outgoing": [_person(other[f.id], friendshipId=f.id) for f in rows if not f.accepted and f.requester_id == user.id],
        }


@router.post("/friends/request", dependencies=[Depends(rate_limit("friend-request", 30))])
def request_friend(body: FriendIn, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        target = s.scalar(select(User).where(User.friend_code == body.code.strip().upper()))
        if target is None:
            raise HTTPException(404, "no one has that friend code")
        if target.is_guest:
            raise HTTPException(404, "no one has that friend code")
        if target.id == user.id:
            raise HTTPException(422, "that's your own code")
        if s.scalar(select(Block.id).where(
            ((Block.blocker_id == user.id) & (Block.blocked_id == target.id)) | ((Block.blocker_id == target.id) & (Block.blocked_id == user.id))
        )):
            raise HTTPException(404, "no one has that friend code")  # the same answer, so a block can't be detected
        existing = s.scalar(select(Friendship).where(
            ((Friendship.requester_id == user.id) & (Friendship.addressee_id == target.id))
            | ((Friendship.requester_id == target.id) & (Friendship.addressee_id == user.id))
        ))
        if existing is not None:
            if existing.accepted:
                raise HTTPException(409, "you're already friends")
            if existing.addressee_id == user.id:  # they asked first, so this completes it
                existing.accepted = True
                notify(s, target.id, "friend_accepted", actor_id=user.id, name=display(user))
                return {"status": "accepted"}
            raise HTTPException(409, "you already sent that request")
        s.add(Friendship(requester_id=user.id, addressee_id=target.id))
        notify(s, target.id, "friend_request", actor_id=user.id, name=display(user))
        return {"status": "sent"}


@router.post("/friends/{friendship_id}/accept")
def accept_friend(friendship_id: int, request: Request, user: User = Depends(require_member)):
    with request.app.state.Session() as s, s.begin():
        f = s.get(Friendship, friendship_id)
        if f is None or f.addressee_id != user.id:
            raise HTTPException(404, "no such request")
        f.accepted = True
        notify(s, f.requester_id, "friend_accepted", actor_id=user.id, name=display(user))
        return {"ok": True}


@router.delete("/friends/{friendship_id}")
def remove_friend(friendship_id: int, request: Request, user: User = Depends(require_member)):
    """Remove a friend, decline a request or cancel one you sent."""
    with request.app.state.Session() as s, s.begin():
        f = s.get(Friendship, friendship_id)
        if f is None or user.id not in (f.requester_id, f.addressee_id):
            raise HTTPException(404, "no such friendship")
        cancel_between(s, f.requester_id, f.addressee_id)
        s.delete(f)
        return {"ok": True}
