"""Security headers, request size limits, rate limits, the client address and sessions."""

import pytest
from conftest import fake_google, login, make_settings
from fastapi.testclient import TestClient

from app.deps import RateLimiter
from app.main import create_app
from app.security import client_ip


def make_client(tmp_path, **kw):
    app = create_app(make_settings(tmp_path, **kw), google_verifier=fake_google)
    return app, TestClient(app)


# --- headers ----------------------------------------------------------------------------

def test_api_and_page_responses_carry_security_headers(client):
    r = client.get("/api/health")
    csp = r.headers["content-security-policy"]
    assert "default-src 'self'" in csp and "frame-ancestors 'self'" in csp and "object-src 'none'" in csp
    assert "https://accounts.google.com/gsi/client" in csp  # sign-in still works
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "geolocation=()" in r.headers["permissions-policy"]
    assert r.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "strict-transport-security" not in r.headers  # plain http (local)


def test_hsts_only_over_https(client):
    r = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
    assert r.headers["strict-transport-security"].startswith("max-age=")


def test_a_games_own_stricter_policy_is_not_replaced(client):
    r = client.get("/api/game-files/dummy-arcade/index.html")
    assert r.status_code == 200
    assert "connect-src 'none'" in r.headers["content-security-policy"]
    assert "accounts.google.com" not in r.headers["content-security-policy"]


def test_refusals_carry_headers_too(client):
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.headers["x-content-type-options"] == "nosniff"


def test_interactive_docs_are_off_in_production(tmp_path):
    from app.config import Settings
    s = Settings(env="prod", database_url="postgresql://u:p@ep-x.neon.tech/arcadia", secret="x" * 40, google_client_id="g")
    s.games_dir = make_settings(tmp_path).games_dir
    app = create_app(s)
    assert app.docs_url is None and app.openapi_url is None
    # and available in development
    assert create_app(make_settings(tmp_path)).docs_url == "/docs"


# --- request size -----------------------------------------------------------------------

def test_oversized_bodies_are_refused(tmp_path):
    app, c = make_client(tmp_path, max_body_bytes=1000)
    with c:
        assert c.post("/api/auth/google", json={"credential": "a" * 3000}).status_code == 413
        assert c.post("/api/auth/google", content=b"x" * 2000, headers={"Content-Type": "application/json"}).status_code == 413
        assert c.post("/api/auth/google", json={"credential": "user:" + "a"}).status_code != 413


def test_chunked_bodies_over_the_limit_are_refused(tmp_path):
    app, c = make_client(tmp_path, max_body_bytes=1000)

    def chunks():
        for _ in range(5):
            yield b"x" * 500

    with c:
        assert c.post("/api/auth/google", content=chunks(), headers={"Content-Type": "application/json"}).status_code == 413


def test_a_bad_content_length_is_a_400(tmp_path):
    app, c = make_client(tmp_path)
    with c:
        assert c.post("/api/auth/guest", headers={"Content-Length": "abc"}).status_code in (400, 422)


# --- client address ---------------------------------------------------------------------

class Req:
    def __init__(self, xff=None, host="10.0.0.9"):
        self.headers = {"x-forwarded-for": xff} if xff else {}
        self.client = type("C", (), {"host": host})()


@pytest.mark.parametrize("xff,hops,expected", [
    (None, 1, "10.0.0.9"),
    ("203.0.113.5", 1, "203.0.113.5"),
    ("1.2.3.4, 203.0.113.5", 1, "203.0.113.5"),      # a client-written first entry is ignored
    ("9.9.9.9, 203.0.113.5, 172.16.0.1", 2, "203.0.113.5"),
    ("203.0.113.5", 2, "10.0.0.9"),                  # fewer entries than proxies: use the connection
    ("1.2.3.4", 0, "10.0.0.9"),                      # no proxy configured: headers are not trusted at all
])
def test_client_ip_ignores_what_a_visitor_can_write(xff, hops, expected):
    assert client_ip(Req(xff), hops) == expected


def test_a_spoofed_forwarded_header_does_not_dodge_the_guest_limit(tmp_path):
    app, c = make_client(tmp_path, guest_limit_per_hour=2)
    with c:
        for i in range(2):
            fresh = TestClient(app)
            assert fresh.post("/api/auth/guest", headers={"X-Forwarded-For": f"6.6.6.{i}, 203.0.113.5"}).status_code == 200
        assert TestClient(app).post("/api/auth/guest", headers={"X-Forwarded-For": "7.7.7.7, 203.0.113.5"}).status_code == 429


def test_client_ip_endpoint_reports_what_the_server_sees(client):
    body = client.get("/api/client-ip", headers={"X-Forwarded-For": "1.1.1.1, 203.0.113.5"}).json()
    assert body == {"ip": "203.0.113.5", "hops": 1, "forwardedEntries": 2}


# --- rate limits ------------------------------------------------------------------------

def test_rate_limiter_counts_a_window_and_forgets():
    r = RateLimiter(2, window=10)
    assert r.allow("a", now=0) and r.allow("a", now=1) and not r.allow("a", now=2)
    assert r.allow("b", now=2)
    assert r.retry_after("a", now=2) == 8
    assert r.allow("a", now=11)  # the first hit has aged out


def test_league_codes_cannot_be_guessed_without_limit(app, alice):
    codes = [alice.post("/api/leagues/join", json={"code": f"ZZZZ{i:02d}"[:6]}) for i in range(15)]
    assert {r.status_code for r in codes} == {404}
    r = alice.post("/api/leagues/join", json={"code": "ABCDEF"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1


def test_friend_code_guessing_is_limited(app, alice):
    statuses = [alice.post("/api/friends/request", json={"code": f"AAAA{i % 10}"}).status_code for i in range(31)]
    assert statuses[:30] == [404] * 30 and statuses[30] == 429


def test_one_player_hitting_a_limit_does_not_block_another(app, alice, bob):
    for _ in range(15):
        alice.post("/api/leagues/join", json={"code": "ABCDEF"})
    assert alice.post("/api/leagues/join", json={"code": "ABCDEF"}).status_code == 429
    assert bob.post("/api/leagues/join", json={"code": "ABCDEF"}).status_code == 404


def test_google_sign_in_attempts_are_limited_by_address(app):
    c = TestClient(app)
    codes = [c.post("/api/auth/google", json={"credential": "bad"}).status_code for _ in range(31)]
    assert codes[:30] == [401] * 30 and codes[30] == 429


def test_limits_can_be_switched_off(tmp_path):
    app, c = make_client(tmp_path, rate_limits=False)
    with c:
        assert all(c.post("/api/auth/google", json={"credential": "bad"}).status_code == 401 for _ in range(40))


# --- sessions ---------------------------------------------------------------------------

def test_sign_out_everywhere_ends_every_device(app, client):
    a = login(app, "Cara")
    b = login(app, "Cara")  # a second device, same account
    assert a.get("/api/me").json()["user"]["name"] == "Cara" and b.get("/api/me").json()["user"]["name"] == "Cara"
    assert a.post("/api/auth/logout-all").status_code == 200
    assert a.get("/api/me").json()["user"] is None
    assert b.get("/api/me").json()["user"] is None


def test_signing_in_from_a_guest_retires_the_guest_cookie(app, client):
    guest = TestClient(app)
    guest.post("/api/auth/guest")
    old_cookie = guest.cookies.get("arcadia_session")
    assert guest.post("/api/auth/google", json={"credential": "sub1:dana@example.com"}).status_code == 200
    assert guest.cookies.get("arcadia_session") != old_cookie
    thief = TestClient(app)
    thief.cookies.set("arcadia_session", old_cookie)
    assert thief.get("/api/me").json()["user"] is None
    assert guest.get("/api/me").json()["user"]["name"] == "dana" or guest.get("/api/me").json()["user"] is not None
