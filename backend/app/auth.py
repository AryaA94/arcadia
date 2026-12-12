"""Sign-in: Google (ported from Westerndle), a dev-only login for local testing, and the session cookie."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .db import LoginSession, User
from .deps import COOKIE, SESSION_DAYS, check_origin, cookie_secure, current_user, hash_token, new_token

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


def user_json(u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email, "picture": u.picture, "friendCode": u.friend_code}


def _sign_in(request: Request, response: Response, sub: str, email: str, name: str | None, picture: str | None) -> dict:
    Session = request.app.state.Session
    raw, now = new_token(), datetime.now(timezone.utc)
    for attempt in (1, 2):  # a first sign-in from two tabs can collide on the unique id
        try:
            with Session() as s, s.begin():
                user = s.scalar(select(User).where(User.google_sub == sub))
                if user is None:
                    user = User(google_sub=sub, email=email, name=name, picture=picture)
                    s.add(user)
                    s.flush()
                else:
                    user.email, user.name, user.picture, user.last_login_at = email, name, picture, now
                s.add(LoginSession(token_hash=hash_token(raw), user_id=user.id, expires_at=now + timedelta(days=SESSION_DAYS)))
                for old in s.scalars(select(LoginSession).where(LoginSession.expires_at < now)):
                    s.delete(old)
                out = {"user": user_json(user)}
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


@router.post("/auth/google")
def google_sign_in(body: CredentialIn, request: Request, response: Response):
    check_origin(request)
    st = request.app.state.settings
    if not st.google_client_id:
        raise HTTPException(503, "Google sign-in isn't set up on this server")
    try:
        claims = request.app.state.verify_google(body.credential)
    except Exception:
        raise HTTPException(401, "couldn't verify that Google sign-in")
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


@router.get("/me")
def me(user: User | None = Depends(current_user)):
    return {"user": user_json(user) if user else None}
