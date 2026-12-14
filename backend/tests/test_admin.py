"""Roles, the admin area, bans, score invalidation and the audit trail."""

import pytest
from conftest import login
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_leagues import add_score, app_today, make_league

from app.db import AuditLog, Score, User


@pytest.fixture()
def boss(app, client):
    c = login(app, "Boss")
    yield c
    c.__exit__(None, None, None)


def uid(app, name):
    with app.state.Session() as s:
        return s.scalar(select(User.id).where(User.name == name))


def audit_actions(app):
    with app.state.Session() as s:
        return [a.action for a in s.scalars(select(AuditLog).order_by(AuditLog.id))]


ADMIN_ROUTES = [
    ("get", "/api/admin/overview", None),
    ("get", "/api/admin/users", None),
    ("post", "/api/admin/users/1/ban", {"reason": "because"}),
    ("post", "/api/admin/users/1/unban", None),
    ("post", "/api/admin/users/1/sign-out", None),
    ("get", "/api/admin/reports", None),
    ("post", "/api/admin/reports/1/resolve", {"status": "dismissed"}),
    ("get", "/api/admin/scores", None),
    ("post", "/api/admin/scores/1/invalidate", {"reason": "because"}),
    ("post", "/api/admin/scores/1/restore", None),
    ("get", "/api/admin/audit", None),
]


# --- who is an administrator --------------------------------------------------------------------

def test_the_configured_email_is_an_admin_and_others_are_not(boss, alice):
    assert boss.get("/api/me").json()["user"]["isAdmin"] is True
    assert alice.get("/api/me").json()["user"]["isAdmin"] is False


@pytest.mark.parametrize("method,path,body", ADMIN_ROUTES)
def test_every_admin_route_refuses_everyone_else(app, client, alice, method, path, body):
    anon = TestClient(app)
    guest = TestClient(app)
    guest.post("/api/auth/guest")
    for who, expected in ((anon, 401), (guest, 403), (alice, 403)):
        r = getattr(who, method)(path, **({"json": body} if body else {}))
        assert r.status_code == expected, (who, r.text)


def test_a_player_cannot_make_themselves_admin(app, client):
    c = TestClient(app)
    r = c.post("/api/auth/dev", json={"name": "Mallory", "role": "admin", "isAdmin": True, "email": "boss@dev.local"})
    assert r.status_code == 200 and r.json()["user"]["isAdmin"] is False
    assert c.get("/api/admin/overview").status_code == 403


def test_a_stored_role_alone_grants_nothing(app, alice):
    with app.state.Session() as s, s.begin():
        s.get(User, uid(app, "Alice")).role = "admin"
    assert alice.get("/api/admin/overview").status_code == 403


def test_removing_an_email_from_the_list_ends_access_at_once(app, boss):
    assert boss.get("/api/admin/overview").status_code == 200
    app.state.settings.admin_emails = frozenset()
    assert boss.get("/api/admin/overview").status_code == 403


def test_a_guest_can_never_be_an_admin(app, client):
    c = TestClient(app)
    c.post("/api/auth/guest")
    with app.state.Session() as s, s.begin():
        u = s.scalar(select(User).where(User.is_guest.is_(True)))
        u.role, u.email = "admin", "boss@dev.local"
    assert c.get("/api/admin/overview").status_code == 403


# --- reading ------------------------------------------------------------------------------------

def test_overview_and_user_list(app, boss, alice, bob):
    o = boss.get("/api/admin/overview").json()
    assert o["users"] == 3 and o["openReports"] == 0
    users = boss.get("/api/admin/users").json()
    assert users["total"] == 3 and {u["name"] for u in users["items"]} == {"Boss", "Alice", "Bob"}
    assert [u["name"] for u in boss.get("/api/admin/users?q=ali").json()["items"]] == ["Alice"]
    assert next(u for u in users["items"] if u["name"] == "Boss")["isAdmin"] is True


def test_lists_are_paginated_and_capped(app, boss, alice, bob):
    page = boss.get("/api/admin/users?limit=2&page=2").json()
    assert page["page"] == 2 and page["pages"] == 2 and len(page["items"]) == 1
    assert len(boss.get("/api/admin/users?limit=5000").json()["items"]) == 3
    assert boss.get("/api/admin/users?page=99").json()["items"] == []


# --- bans ---------------------------------------------------------------------------------------

def test_banning_locks_the_account_everywhere_and_is_audited(app, boss, alice):
    r = boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "spamming league names"})
    assert r.status_code == 200
    assert alice.get("/api/me").json() == {"user": None, "suspended": True}
    assert alice.get("/api/games").status_code == 403
    assert alice.post("/api/leagues", json={"name": "x"}).status_code == 403
    assert alice.post("/api/auth/guest").status_code == 403
    assert TestClient(app).post("/api/auth/dev", json={"name": "Alice"}).status_code == 403  # signing in again is refused too
    assert audit_actions(app) == ["user.ban"]


def test_unbanning_restores_access(app, boss, alice):
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "temporary"})
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/unban")
    assert alice.get("/api/me").json()["user"]["name"] == "Alice"
    assert audit_actions(app) == ["user.ban", "user.unban"]


def test_admins_cannot_be_suspended_from_the_admin_area(app, boss):
    assert boss.post(f"/api/admin/users/{uid(app, 'Boss')}/ban", json={"reason": "oops"}).status_code == 403
    login(app, "Boss2")
    app.state.settings.admin_emails = frozenset({"boss@dev.local", "boss2@dev.local"})
    other = login(app, "Boss2")
    assert boss.post(f"/api/admin/users/{uid(app, 'Boss2')}/ban", json={"reason": "oops"}).status_code == 403
    other.__exit__(None, None, None)


def test_a_reason_is_required_for_a_ban(app, boss, alice):
    assert boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": ""}).status_code == 422
    assert boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={}).status_code == 422


def test_sensitive_actions_need_a_recent_sign_in(tmp_path):
    from conftest import fake_google, make_settings

    from app.main import create_app
    app = create_app(make_settings(tmp_path, admin_reauth_minutes=0), google_verifier=fake_google)
    with TestClient(app):
        boss = login(app, "Boss")
        alice = login(app, "Alice")
        r = boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "later"})
        assert r.status_code == 403 and r.json()["detail"] == "reauth_required"
        assert alice.get("/api/me").json()["user"]["name"] == "Alice"  # nothing happened
        assert boss.get("/api/admin/overview").status_code == 200       # reading needs no fresh sign-in


def test_admin_can_sign_a_player_out_everywhere(app, boss, alice):
    assert boss.post(f"/api/admin/users/{uid(app, 'Alice')}/sign-out").json()["sessions"] == 1
    assert alice.get("/api/me").json()["user"] is None
    assert audit_actions(app) == ["user.sign_out_all"]


def test_unknown_targets_are_404(boss):
    assert boss.post("/api/admin/users/9999/ban", json={"reason": "nobody"}).status_code == 404
    assert boss.post("/api/admin/users/9999/unban").status_code == 404
    assert boss.post("/api/admin/scores/9999/invalidate", json={"reason": "nothing"}).status_code == 404
    assert boss.post("/api/admin/reports/9999/resolve", json={"status": "dismissed"}).status_code == 404


# --- scores -------------------------------------------------------------------------------------

def standings_points(c, lg):
    return {r["name"]: r["points"] for r in c.get(f"/api/leagues/{lg['id']}?period=all").json()["standings"]}


def test_invalidating_a_score_removes_it_from_leagues_and_stats(app, boss, alice, bob):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    add_score(app, "Alice", "westerndle", 90, True)
    add_score(app, "Bob", "westerndle", 40, True)
    assert standings_points(alice, lg) == {"Alice": 90, "Bob": 40}
    sid = boss.get(f"/api/admin/scores?userId={uid(app, 'Alice')}").json()["items"][0]["id"]
    assert boss.post(f"/api/admin/scores/{sid}/invalidate", json={"reason": "impossible time"}).status_code == 200
    assert standings_points(alice, lg) == {"Alice": 0, "Bob": 40}
    assert alice.get("/api/me/stats").json()["verifiedPlays"] == 0
    assert alice.get("/api/me/scores").json()[0]["invalidated"] is True
    assert boss.post(f"/api/admin/scores/{sid}/restore").status_code == 200
    assert standings_points(alice, lg) == {"Alice": 90, "Bob": 40}
    assert audit_actions(app) == ["score.invalidate", "score.restore"]


def test_an_invalidated_play_cannot_be_submitted_again(app, boss, alice):
    from urllib.parse import parse_qs, urlsplit

    from app.config import Settings
    app.state.settings.partner_keys = {"westerndle": "k" * 32}
    token = parse_qs(urlsplit(alice.post("/api/games/westerndle/launch").json()["url"]).query)["arcadia"][0]
    send = lambda raw: TestClient(app).post("/api/partner/westerndle/score", json={"token": token, "raw": raw, "playKey": app_today().isoformat()}, headers={"Authorization": "Bearer " + "k" * 32})  # noqa: E731
    assert send(2).json()["duplicate"] is False
    sid = boss.get("/api/admin/scores").json()["items"][0]["id"]
    boss.post(f"/api/admin/scores/{sid}/invalidate", json={"reason": "cheating"})
    again = send(7).json()
    assert again["duplicate"] is True and again["points"] == round(2 / 7 * 100)   # the replay changed nothing
    with app.state.Session() as s:
        (row,) = s.scalars(select(Score))
        assert row.invalidated_at is not None and row.invalidated_reason == "cheating"
    assert isinstance(Settings, type)


def test_score_list_filters(app, boss, alice, bob):
    add_score(app, "Alice", "westerndle", 50, True)
    add_score(app, "Bob", "dummy-arcade", 20, False)
    assert boss.get("/api/admin/scores").json()["total"] == 2
    assert [s["player"] for s in boss.get("/api/admin/scores?game=dummy-arcade").json()["items"]] == ["Bob"]
    assert [s["player"] for s in boss.get(f"/api/admin/scores?userId={uid(app, 'Alice')}").json()["items"]] == ["Alice"]


def test_audit_log_is_readable_filterable_and_append_only(app, boss, alice):
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "first reason"})
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/unban")
    log = boss.get("/api/admin/audit").json()
    assert [a["action"] for a in log["items"]] == ["user.unban", "user.ban"]  # newest first
    assert log["items"][1]["actor"] == "Boss" and log["items"][1]["details"] == {"reason": "first reason"}
    assert [a["action"] for a in boss.get("/api/admin/audit?action=user.ban").json()["items"]] == ["user.ban"]
    assert "email" not in str(log).lower()  # ids and reasons only
    assert set(app.openapi()["paths"]["/api/admin/audit"]) == {"get"}  # no way to edit or delete entries through the API
