"""End-to-end check of the Integration API over real HTTP, using the partner client exactly as a partner would.

Needs the app running in dev mode with ARCADIA_PARTNER_KEY_WESTERNDLE set to PARTNER_KEY (e2e/run.sh does both).
"""

import json
import os
import sys
import time
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from arcadia_partner import ArcadiaError, ArcadiaPartner, code_from_url  # noqa: E402

base = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
key = os.environ["PARTNER_KEY"]
stamp = format(int(time.time()), "x")[-5:]

player = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))


def call(path, body=None, method=None):
    req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json"}, method=method)  # noqa: S310 (the local test server)
    with player.open(req, timeout=15) as r:  # noqa: S310
        return json.load(r)


call("/api/auth/dev", {"name": f"Pat{stamp}"})
arcadia = ArcadiaPartner(base, "westerndle", key)
assert arcadia.ping()["game"]["key"] == "westerndle"

url = call("/api/games/westerndle/launch", method="POST")["url"]
code = code_from_url(url)
assert code and "arcadia=" in url
session = arcadia.exchange(code)
assert session["player"]["name"] == f"Pat{stamp}"
result = arcadia.submit(session["sessionId"], 6, {"guesses": 6})
assert result == {"accepted": True, "points": 86, "duplicate": False, "sessionId": session["sessionId"]}, result
assert arcadia.submit(session["sessionId"], 6, {"guesses": 6})["duplicate"] is True

for bad, status in ((lambda: arcadia.exchange(code), 409), (lambda: arcadia.submit(session["sessionId"], 1), 409), (lambda: ArcadiaPartner(base, "westerndle", "x" * 32).ping(), 401)):
    try:
        bad()
    except ArcadiaError as e:
        assert e.status == status, (status, e)
    else:
        raise AssertionError("expected a refusal")

assert call("/api/me/progress")["xp"] > 0  # the result earned XP like any verified play
print("partner e2e: ok")
