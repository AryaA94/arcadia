"""A player's own scores and per-game stats."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select

from .db import Score, User
from .deps import require_user

router = APIRouter(prefix="/api/me")


@router.get("/scores")
def my_scores(request: Request, limit: int = 60, user: User = Depends(require_user)):
    """Newest first. The frontend draws the trace from these (verified solid, unverified dashed)."""
    with request.app.state.Session() as s:
        rows = s.scalars(select(Score).where(Score.user_id == user.id).order_by(Score.played_on.desc(), Score.id.desc()).limit(max(1, min(limit, 200)))).all()
        return [
            {"id": r.id, "game": r.game_key, "playedOn": r.played_on.isoformat(), "raw": r.raw, "points": r.points, "verified": r.verified, "invalidated": r.invalidated_at is not None}
            for r in rows
        ]


@router.get("/stats")
def my_stats(request: Request, user: User = Depends(require_user)):
    with request.app.state.Session() as s:
        rows = s.execute(
            select(Score.game_key, Score.verified, func.count(), func.max(Score.points), func.avg(Score.points))
            .where(Score.user_id == user.id, Score.invalidated_at.is_(None))
            .group_by(Score.game_key, Score.verified)
        ).all()
        verified_total = s.scalar(select(func.count()).where(Score.user_id == user.id, Score.verified.is_(True), Score.invalidated_at.is_(None))) or 0
        return {
            "games": [{"game": g, "verified": v, "plays": n, "best": b, "average": round(float(a), 1)} for g, v, n, b, a in rows],
            "verifiedPlays": verified_total,
        }
