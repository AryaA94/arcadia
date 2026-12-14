"""Arcadia partner client: report verified results from your game's server. Python 3.9+, standard library only.

    from arcadia_partner import ArcadiaPartner, code_from_url

    arcadia = ArcadiaPartner("https://arcadia-r7vd.onrender.com", "my-game", os.environ["ARCADIA_PARTNER_KEY"])

    # 1. The player arrives from Arcadia with ?arcadia_code=... in the address.
    session = arcadia.exchange(code_from_url(request_url))      # spend the code once; keep session["sessionId"]
    # 2. When they finish, from your server (never from the browser):
    arcadia.submit(session["sessionId"], raw=6, details={"guesses": 6})

Run this on your server only. The partner key must never reach a browser, a repository or a log.
Network errors, 429 and 5xx answers are retried with a pause (Arcadia's free host can take a minute to wake up);
a 4xx answer means something is wrong with the request and is raised at once as ArcadiaError.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlsplit

__all__ = ["ArcadiaError", "ArcadiaPartner", "code_from_url"]




class ArcadiaError(Exception):
    """Arcadia refused the request (`status` is the HTTP status, 0 if it could not be reached at all)."""

    def __init__(self, status: int, message: str):
        super().__init__(f"{status}: {message}" if status else message)
        self.status = status
        self.message = message


def code_from_url(url: str) -> str | None:
    """The one-time code in the address the player arrived at (`?arcadia_code=...`), or None."""
    values = parse_qs(urlsplit(url).query).get("arcadia_code")
    return values[0] if values else None


def _urllib_transport(method: str, url: str, headers: dict, body: bytes | None, timeout: float):
    req = urllib.request.Request(url, data=body, headers=headers, method=method)  # noqa: S310 (https URL chosen by the integrator)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()


class ArcadiaPartner:
    def __init__(self, base_url: str, game: str, key: str, *, timeout: float = 15.0, retries: int = 4, backoff: float = 2.0, transport=None, sleep=time.sleep):
        if not key:
            raise ValueError("a partner key is required")
        self.base = base_url.rstrip("/")
        self.game = game
        self._key = key
        self.timeout, self.retries, self.backoff = timeout, retries, backoff
        self._transport = transport or _urllib_transport
        self._sleep = sleep

    def __repr__(self) -> str:  # never show the key
        return f"ArcadiaPartner({self.base!r}, {self.game!r}, key=***)"

    def _call(self, method: str, path: str, payload: dict | None = None) -> dict:
        url = f"{self.base}/api/v1/games/{self.game}{path}"
        headers = {"Authorization": f"Bearer {self._key}", "Accept": "application/json", "User-Agent": "arcadia-partner-sdk/1"}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode()
            headers["Content-Type"] = "application/json"
        last = "could not reach Arcadia"
        for attempt in range(self.retries + 1):
            wait = self.backoff * (2 ** attempt)
            try:
                status, resp_headers, raw = self._transport(method, url, headers, body, self.timeout)
            except OSError as e:  # includes timeouts and refused connections
                status, resp_headers, raw, last = 0, {}, b"", f"could not reach Arcadia ({e})"
            else:
                try:
                    data = json.loads(raw or b"{}")
                except ValueError:
                    data = {}
                if status < 300:
                    return data
                last = data.get("detail") if isinstance(data.get("detail"), str) else f"HTTP {status}"
                if status not in (429, 502, 503, 504) and status < 500:
                    raise ArcadiaError(status, last)
                retry_after = {k.lower(): v for k, v in resp_headers.items()}.get("retry-after", "")
                if retry_after.isdigit():
                    wait = min(float(retry_after), 60.0)
            if attempt < self.retries:
                self._sleep(wait)
        raise ArcadiaError(status, last)

    def ping(self) -> dict:
        """Check the key works; returns the game's name, cadence and score range as Arcadia has them."""
        return self._call("GET", "")

    def exchange(self, code: str) -> dict:
        """Spend the player's one-time code. Returns sessionId, day, expiresAt and player {id, name, isGuest}."""
        return self._call("POST", "/sessions", {"code": code})

    def session(self, session_id: str) -> dict:
        """The state of a session: open, submitted or expired."""
        return self._call("GET", f"/sessions/{session_id}")

    def submit(self, session_id: str, raw: float, details: dict | None = None) -> dict:
        """Report the finished game. Safe to repeat with the same values; different values for a session are refused (409)."""
        return self._call("POST", f"/sessions/{session_id}/result", {"raw": raw, "details": details or {}})
