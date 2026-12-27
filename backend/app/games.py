"""The game catalogue, verified games (server-held), and sandboxed runs (unverified scores)."""

from __future__ import annotations

import copy
import json
import math
from datetime import UTC, datetime
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .db import ArcadeRun, GameSession, Score, User
from .deps import current_user, rate_limit, require_user, today
from .gamekit import GameError
from .overrides import enabled_games, is_enabled
from .registry import GameDef
from .scoring import raw_range, to_points

router = APIRouter(prefix="/api")
def sandbox_csp(capabilities: tuple[str, ...] = ()) -> str:
    """The Content-Security-Policy for a sandboxed game's files: scripts and styles from itself, no network at all.

    A game can opt in (in manifest.json) to compiling WebAssembly ("wasm"), building functions at run time
    ("eval", which Emscripten's embind needs) or loading Google Fonts ("fonts"). None of them gives it a way to send
    data anywhere: connect-src stays 'none', and the iframe has no cookies, storage or access to the hub.
    """
    script = "'self' 'unsafe-inline'" + (" 'wasm-unsafe-eval'" if "wasm" in capabilities else "") + (" 'unsafe-eval'" if "eval" in capabilities else "")
    style = "'self' 'unsafe-inline'" + (" https://fonts.googleapis.com" if "fonts" in capabilities else "")
    font = "'self' data:" + (" https://fonts.gstatic.com" if "fonts" in capabilities else "")
    return (
        f"sandbox allow-scripts; default-src 'self' data: blob:; script-src {script}; style-src {style}; "
        f"font-src {font}; connect-src 'none'; form-action 'none'; frame-ancestors 'self'"
    )


SANDBOX_CSP = sandbox_csp()
MAX_RUN_AGE_S = 2 * 3600


def get_game(request: Request, key: str, *, kind: str | None = None) -> GameDef:
    """The game with this key. `kind` ("verified", "sandboxed" or "external") 404s if it is a different kind."""
    game = request.app.state.registry.get(key)
    if game is None or not is_enabled(request, game) or (kind is not None and game.type != kind):
        raise HTTPException(404, "no such game")
    return game


def _ctx(request: Request, game: GameDef, day) -> SimpleNamespace:
    return SimpleNamespace(day=day, key=game.key, secret=request.app.state.settings.secret)


def _status_for(request: Request, s, user: User | None) -> dict[str, dict]:
    """Per game: today's result for daily games, best score for anytime ones."""
    if user is None:
        return {}
    day, out = today(request), {}
    for g in enabled_games(request):
        if g.cadence == "daily":
            score = s.scalar(select(Score).where(Score.user_id == user.id, Score.game_key == g.key, Score.played_on == day))
            if score:
                out[g.key] = {"state": "done", "points": score.points, "verified": score.verified and score.invalidated_at is None}
            elif g.type == "verified" and s.scalar(select(GameSession.id).where(GameSession.user_id == user.id, GameSession.game_key == g.key, GameSession.day == day)):
                out[g.key] = {"state": "playing"}
            else:
                out[g.key] = {"state": "new"}
        else:
            best, plays = s.execute(
                select(func.max(Score.points), func.count()).where(Score.user_id == user.id, Score.game_key == g.key, Score.invalidated_at.is_(None))
            ).one()
            out[g.key] = {"state": "done" if plays else "new", "best": best, "plays": plays, "verified": g.verified}
    return out


@router.get("/games")
def list_games(request: Request, user: User | None = Depends(current_user)):
    with request.app.state.Session() as s:
        status = _status_for(request, s, user)
    return {
        "date": today(request).isoformat(),
        "games": [{**g.public(), "status": status.get(g.key)} for g in enabled_games(request)],
    }


# --- verified games ---------------------------------------------------------------


@router.get("/games/{key}/info")
def game_info(key: str, request: Request):
    game = get_game(request, key, kind="verified")
    fn = getattr(game.module, "info", None)
    return fn() if callable(fn) else {}


def _get_or_create_session(request: Request, s, user: User, game: GameDef, day) -> GameSession:
    q = select(GameSession).where(GameSession.user_id == user.id, GameSession.game_key == game.key, GameSession.day == day).with_for_update()
    gs = s.scalar(q)
    if gs is None:
        gs = GameSession(user_id=user.id, game_key=game.key, day=day, state=game.module.new_game(_ctx(request, game, day)))
        s.add(gs)
        try:
            s.flush()
        except IntegrityError:  # another request made it first
            s.rollback()
            gs = s.scalar(q)
    return gs


@router.get("/games/{key}/play")
def play(key: str, request: Request, user: User = Depends(require_user)):
    game = get_game(request, key, kind="verified")
    with request.app.state.Session() as s, s.begin():
        gs = _get_or_create_session(request, s, user, game, today(request))
        points = s.scalar(select(Score.points).where(Score.user_id == user.id, Score.game_key == game.key, Score.play_key == today(request).isoformat())) if gs.done else None
        return {"view": game.module.view(copy.deepcopy(gs.state)), "done": gs.done, "points": points}


class ActIn(BaseModel):
    action: dict = Field(default_factory=dict)


@router.post("/games/{key}/act", dependencies=[Depends(rate_limit("act", 600))])
def act(key: str, body: ActIn, request: Request, user: User = Depends(require_user)):
    game = get_game(request, key, kind="verified")
    day = today(request)
    with request.app.state.Session() as s, s.begin():
        gs = _get_or_create_session(request, s, user, game, day)
        if gs.done:
            raise HTTPException(409, "that game is already finished")
        try:
            new_state = game.module.act(copy.deepcopy(gs.state), body.action, _ctx(request, game, day))
        except GameError as e:
            raise HTTPException(400, str(e)) from None
        gs.state = new_state
        raw = game.module.result(copy.deepcopy(new_state))
        points = None
        if raw is not None:
            lo, hi = raw_range(game.score)
            if not (lo <= raw <= hi):
                raise HTTPException(500, "the game produced a score outside its declared range")
            gs.done = True
            points = to_points(game.score, raw)
            s.add(Score(
                user_id=user.id, game_key=game.key, play_key=day.isoformat(), played_on=day, raw=float(raw),
                points=points, verified=True, details={},
            ))
            s.flush()
            from .progress import sync_progress

            progress = sync_progress(s, user.id, request)
            from .social import after_result

            after_result(s, request, user.id, game.key)
        return {"view": game.module.view(copy.deepcopy(new_state)), "done": gs.done, "points": points, **({"progress": progress} if points is not None else {})}


# --- sandboxed games --------------------------------------------------------------


@router.post("/arcade/{key}/runs", dependencies=[Depends(rate_limit("run-start", 300))])
def start_run(key: str, request: Request, user: User = Depends(require_user)):
    game = get_game(request, key, kind="sandboxed")
    with request.app.state.Session() as s, s.begin():
        run = ArcadeRun(user_id=user.id, game_key=game.key)
        s.add(run)
        s.flush()
        return {"runId": run.id}


class RunScoreIn(BaseModel):
    raw: float
    details: dict | None = None


@router.post("/arcade/{key}/runs/{run_id}/score", dependencies=[Depends(rate_limit("run-score", 300))])
def submit_run_score(key: str, run_id: str, body: RunScoreIn, request: Request, user: User = Depends(require_user)):
    """Record a score a browser game reported. Always stored as unverified: the server can't see how it was earned."""
    game = get_game(request, key, kind="sandboxed")
    if not math.isfinite(body.raw):
        raise HTTPException(422, "that isn't a valid score")
    lo, hi = raw_range(game.score)
    if not (lo <= body.raw <= hi):
        raise HTTPException(422, f"score must be between {lo:g} and {hi:g}")
    details = body.details if body.details and len(json.dumps(body.details)) <= 1024 else {}
    with request.app.state.Session() as s, s.begin():
        run = s.scalar(select(ArcadeRun).where(ArcadeRun.id == run_id, ArcadeRun.user_id == user.id, ArcadeRun.game_key == game.key).with_for_update())
        if run is None:
            raise HTTPException(404, "unknown run")
        if run.used:
            raise HTTPException(409, "that run already has a score")
        age = (datetime.now(UTC) - run.created_at.replace(tzinfo=run.created_at.tzinfo or UTC)).total_seconds()
        if age > MAX_RUN_AGE_S:
            raise HTTPException(410, "that run expired; start a new one")
        if age < game.min_seconds:
            raise HTTPException(422, "that score came in faster than the game can be played")
        run.used = True
        points = to_points(game.score, body.raw)
        s.add(Score(
            user_id=user.id, game_key=game.key, play_key=run.id, played_on=today(request), raw=body.raw,
            points=points, verified=False, details=details,
        ))
        return {"accepted": True, "points": points, "verified": False}


# --- files --------------------------------------------------------------------------


@router.get("/game-files/_sdk/arcadia-sdk.js", include_in_schema=False)
def sdk_file(request: Request):
    return FileResponse(request.app.state.settings.sdk_dir / "arcadia-sdk.js", media_type="text/javascript")


@router.get("/game-files/{key}/{path:path}", include_in_schema=False)
def game_file(key: str, path: str, request: Request):
    """A game's cover, and for sandboxed games the files of the game itself. Server code is never served."""
    game = get_game(request, key)
    f = (game.folder / path).resolve()
    inside = game.folder.resolve() in f.parents
    allowed = path in game.images if game.type != "sandboxed" else (inside and f.suffix not in (".py", ".pyc"))
    if not (allowed and inside and f.is_file()):
        raise HTTPException(404, "not found")
    headers = {}
    if game.type == "sandboxed":
        # The sandboxed page has an opaque origin, so without the second header browsers refuse its own ES modules and
        # fonts. These files are public and the same for everyone, so letting any origin read them reveals nothing.
        headers = {"Content-Security-Policy": sandbox_csp(game.capabilities), "Access-Control-Allow-Origin": "*"}
    if f.suffix == ".svg":  # an SVG opened directly can run script; images in <img> can't
        headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    return FileResponse(f, headers=headers)
