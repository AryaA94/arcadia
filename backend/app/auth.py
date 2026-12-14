"""Sign-in: Google (ported from Westerndle), a dev-only login for local testing, and the session cookie."""

from __future__ import annotations

import re
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .db import ArcadeRun, Favorite, GameSession, Launch, LoginSession, PlaySession, Score, User
from .deps import COOKIE, SESSION_DAYS, check_origin, cookie_secure, current_user, hash_token, is_admin, new_token, rate_limit, session_user
from .security import client_ip

router = APIRouter(prefix="/api")


def verify_google_token(token: str, client_id: str) -> dict:
    """Check a Google ID token's signature, audience, issuer and expiry, and that the email is verified."""
    from google.auth.transport import requests as grequests
    from google.oauth2 import id_token

    claims = id_token.verify_oauth2_token(token, grequests.Request(), client_id)  # raises ValueError if invalid
    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise ValueError("wrong issuer")
    if not claims.get("email_verified"):
        raise ValueError("email not verified")
    return claims


class CredentialIn(BaseModel):
    credential: str = Field(min_length=1, max_length=4096)


class DevLoginIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


def user_json(u: User, admin: bool = False) -> dict:
    return {
        "id": u.id,
        "name": u.name,
        "email": None if u.is_guest else u.email,
        "picture": u.picture,
        "friendCode": u.friend_code,
        "isGuest": u.is_guest,
        "isAdmin": admin,
    }


def merge_guest(s, guest: User, into: User) -> None:
    """Move a guest's plays into an existing account, then remove the guest.

    Where both have the same play (same game, same day), the account's own is kept, except that a finished
    game beats an unfinished one. Nothing the account already has is overwritten.
    """
    mine = {(r.game_key, r.day): r for r in s.scalars(select(GameSession).where(GameSession.user_id == into.id))}
    for gs in list(s.scalars(select(GameSession).where(GameSession.user_id == guest.id))):
        have = mine.get((gs.game_key, gs.day))
        if have is None:
            gs.user_id = into.id
        elif gs.done and not have.done:
            s.delete(have)
            s.flush()
            gs.user_id = into.id
        else:
            s.delete(gs)
    s.flush()
    have_scores = {(r.game_key, r.play_key) for r in s.scalars(select(Score).where(Score.user_id == into.id))}
    for sc in list(s.scalars(select(Score).where(Score.user_id == guest.id))):
        if (sc.game_key, sc.play_key) in have_scores:
            s.delete(sc)
        else:
            sc.user_id = into.id
    for run in s.scalars(select(ArcadeRun).where(ArcadeRun.user_id == guest.id)):
        run.user_id = into.id
    have_favorites = set(s.scalars(select(Favorite.game_key).where(Favorite.user_id == into.id)))
    for fav in list(s.scalars(select(Favorite).where(Favorite.user_id == guest.id))):
        if fav.game_key in have_favorites:
            s.delete(fav)
        else:
            fav.user_id = into.id
    for launch in s.scalars(select(Launch).where(Launch.user_id == guest.id)):
        launch.user_id = into.id
    for ps in s.scalars(select(PlaySession).where(PlaySession.user_id == guest.id)):
        ps.user_id = into.id  # a game opened as a guest can still report once the player has signed in
    s.flush()
    for ls in s.scalars(select(LoginSession).where(LoginSession.user_id == guest.id)):
        s.delete(ls)
    s.flush()
    s.delete(guest)


def _sign_in(request: Request, response: Response, sub: str, email: str, name: str | None, picture: str | None) -> dict:
    Session = request.app.state.Session
    raw, now = new_token(), datetime.now(UTC)
    guest = session_user(request)
    guest = guest if guest is not None and guest.is_guest else None
    for attempt in (1, 2):  # a first sign-in from two tabs can collide on the unique id
        try:
            with Session() as s, s.begin():
                user = s.scalar(select(User).where(User.google_sub == sub))
                g = s.get(User, guest.id) if guest else None
                if user is None and g is not None:
                    # A guest signing in for the first time: the guest row simply becomes the account.
                    user = g
                    user.google_sub, user.is_guest = sub, False
                    user.email, user.name, user.picture, user.last_login_at = email, name, picture, now
                    for old in s.scalars(select(LoginSession).where(LoginSession.user_id == user.id)):
                        s.delete(old)  # the guest cookie stops working: signing in issues a fresh token
                elif user is None:
                    user = User(google_sub=sub, email=email, name=name, picture=picture)
                    s.add(user)
                    s.flush()
                else:
                    user.email, user.name, user.picture, user.last_login_at = email, name, picture, now
                    if g is not None and g.id != user.id:
                        merge_guest(s, g, user)
                if user.banned_at is not None:
                    raise HTTPException(403, "This account has been suspended.")
                # Administrators are exactly the configured Google emails; nothing a client sends can change this.
                user.role = "admin" if (not user.is_guest and email.lower() in request.app.state.settings.admin_emails) else "player"
                s.flush()
                if not user.is_guest:
                    from .progress import sync_progress

                    sync_progress(s, user.id, request)  # anything a guest earned counts from the moment they sign in
                s.add(LoginSession(token_hash=hash_token(raw), user_id=user.id, expires_at=now + timedelta(days=SESSION_DAYS)))
                for old in s.scalars(select(LoginSession).where(LoginSession.expires_at < now)):
                    s.delete(old)
                out = {"user": user_json(user, is_admin(user, request.app.state.settings))}
            break
        except IntegrityError:
            if attempt == 2:
                raise
    response.set_cookie(COOKIE, raw, max_age=SESSION_DAYS * 86400, httponly=True, secure=cookie_secure(request), samesite="lax", path="/")
    return out


@router.get("/auth/config")
def auth_config(request: Request):
    st = request.app.state.settings
    return {"googleClientId": st.google_client_id, "devLogin": bool(st.dev_login)}


@router.post("/auth/google", dependencies=[Depends(rate_limit("google", 30, 600, by="ip"))])
def google_sign_in(body: CredentialIn, request: Request, response: Response):
    check_origin(request)
    st = request.app.state.settings
    if not st.google_client_id:
        raise HTTPException(503, "Google sign-in isn't set up on this server")
    try:
        claims = request.app.state.verify_google(body.credential)
    except Exception:
        raise HTTPException(401, "couldn't verify that Google sign-in") from None
    sub, email = str(claims.get("sub") or ""), str(claims.get("email") or "")
    if not sub or not email or claims.get("email_verified") is False:
        raise HTTPException(401, "couldn't verify that Google sign-in")
    return _sign_in(request, response, sub, email, claims.get("name"), claims.get("picture"))


@router.post("/auth/dev")
def dev_sign_in(body: DevLoginIn, request: Request, response: Response):
    """Local testing without Google. Off unless the server is in dev mode."""
    check_origin(request)
    if not request.app.state.settings.dev_login:
        raise HTTPException(404, "not found")
    name = body.name.strip()
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "player"
    return _sign_in(request, response, f"dev:{slug}", f"{slug}@dev.local", name, None)


@router.post("/auth/guest")
def guest_sign_in(request: Request, response: Response):
    """Play without an account. Anyone can; it is rate limited per address so it can't be used to flood the database."""
    check_origin(request)
    existing = session_user(request)
    if existing is not None:
        if existing.banned_at is not None:
            raise HTTPException(403, "This account has been suspended.")
        return {"user": user_json(existing, is_admin(existing, request.app.state.settings))}
    ip = client_ip(request, request.app.state.settings.proxy_hops)
    if not request.app.state.guest_limiter.allow(ip):
        raise HTTPException(429, "too many new guests from this connection; try again later or sign in")
    tag = secrets.token_hex(8)
    raw, now = new_token(), datetime.now(UTC)
    with request.app.state.Session() as s, s.begin():
        user = User(google_sub=f"guest:{tag}", email=f"guest-{tag}@guest.invalid", name=f"Guest {secrets.randbelow(9000) + 1000}", is_guest=True)
        s.add(user)
        s.flush()
        s.add(LoginSession(token_hash=hash_token(raw), user_id=user.id, expires_at=now + timedelta(days=SESSION_DAYS)))
        out = {"user": user_json(user)}
    response.set_cookie(COOKIE, raw, max_age=SESSION_DAYS * 86400, httponly=True, secure=cookie_secure(request), samesite="lax", path="/")
    return out


@router.post("/auth/logout")
def sign_out(request: Request, response: Response):
    check_origin(request)
    raw = request.cookies.get(COOKIE)
    if raw:
        with request.app.state.Session() as s, s.begin():
            for row in s.scalars(select(LoginSession).where(LoginSession.token_hash == hash_token(raw))):
                s.delete(row)
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.post("/auth/logout-all")
def sign_out_everywhere(request: Request, response: Response, user: User = Depends(current_user)):
    """End every login this player has, on every device, including this one."""
    check_origin(request)
    if user is not None:
        with request.app.state.Session() as s, s.begin():
            for row in s.scalars(select(LoginSession).where(LoginSession.user_id == user.id)):
                s.delete(row)
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(request: Request):
    user = session_user(request)
    if user is not None and user.banned_at is not None:
        return {"user": None, "suspended": True}
    return {"user": user_json(user, is_admin(user, request.app.state.settings)) if user else None}
