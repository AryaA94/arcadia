"""Blocking, reporting, account export and account deletion."""

import pytest
from conftest import login
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from test_leagues import add_score, make_league

from app.db import (
    ArcadeRun,
    AuditLog,
    Block,
    Friendship,
    GameSession,
    ImportedStats,
    League,
    LeagueMember,
    LoginSession,
    Report,
    Score,
    User,
)


@pytest.fixture()
def boss(app, client):
    c = login(app, "Boss")
    yield c
    c.__exit__(None, None, None)


@pytest.fixture()
def cara(app, client):
    c = login(app, "Cara")
    yield c
    c.__exit__(None, None, None)


def uid(app, name):
    with app.state.Session() as s:
        return s.scalar(select(User.id).where(User.name == name))


def count(app, model, *where):
    with app.state.Session() as s:
        return s.scalar(select(func.count()).select_from(model).where(*where))


def befriend(a, b):
    code = b.get("/api/friends").json()["code"]
    assert a.post("/api/friends/request", json={"code": code}).status_code == 200
    fid = b.get("/api/friends").json()["incoming"][0]["friendshipId"]
    assert b.post(f"/api/friends/{fid}/accept").status_code == 200


# --- blocking -----------------------------------------------------------------------------------

def test_blocking_ends_the_friendship_and_stops_requests_both_ways(app, alice, bob):
    befriend(alice, bob)
    assert alice.post("/api/blocks", json={"userId": uid(app, "Bob")}).status_code == 200
    assert alice.get("/api/friends").json()["friends"] == [] and bob.get("/api/friends").json()["friends"] == []
    bob_code, alice_code = bob.get("/api/friends").json()["code"], alice.get("/api/friends").json()["code"]
    # Both directions look like "no one has that code": the blocked person can't tell they were blocked.
    assert alice.post("/api/friends/request", json={"code": bob_code}).json()["detail"] == "no one has that friend code"
    assert bob.post("/api/friends/request", json={"code": alice_code}).json()["detail"] == "no one has that friend code"
    assert [b["name"] for b in alice.get("/api/blocks").json()] == ["Bob"]
    assert bob.get("/api/blocks").json() == []  # only the blocker sees the list


def test_unblocking_allows_new_requests(app, alice, bob):
    befriend(alice, bob)
    alice.post("/api/blocks", json={"userId": uid(app, "Bob")})
    assert alice.delete(f"/api/blocks/{uid(app, 'Bob')}").status_code == 200
    assert alice.delete(f"/api/blocks/{uid(app, 'Bob')}").status_code == 404
    befriend(alice, bob)


def test_blocking_twice_is_harmless_and_strangers_cannot_be_probed(app, alice, bob, cara):
    befriend(alice, bob)
    assert alice.post("/api/blocks", json={"userId": uid(app, "Bob")}).status_code == 200
    assert alice.post("/api/blocks", json={"userId": uid(app, "Bob")}).status_code == 200
    assert count(app, Block) == 1
    assert alice.post("/api/blocks", json={"userId": uid(app, "Cara")}).status_code == 404   # someone Alice has no link to
    assert alice.post("/api/blocks", json={"userId": 99999}).status_code == 404               # same answer as a real stranger
    assert alice.post("/api/blocks", json={"userId": uid(app, "Alice")}).status_code == 422
    assert alice.post("/api/blocks", json={"userId": 0}).status_code == 422


def test_guests_cannot_block_or_report(app, client):
    g = TestClient(app)
    g.post("/api/auth/guest")
    assert g.post("/api/blocks", json={"userId": 1}).status_code == 403
    assert g.post("/api/reports", json={"targetType": "user", "targetId": 1, "reason": "spam"}).status_code == 403


# --- reporting ----------------------------------------------------------------------------------

def test_report_a_friend_or_a_league_mate_and_an_admin_sees_it(app, alice, bob, boss):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    r = alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Bob"), "reason": "inappropriate_name", "note": " rude name "})
    assert r.status_code == 200 and r.json() == {"ok": True, "duplicate": False}
    items = boss.get("/api/admin/reports").json()["items"]
    assert len(items) == 1
    assert items[0]["reporter"] == "Alice" and items[0]["target"]["name"] == "Bob" and items[0]["note"] == "rude name" and items[0]["status"] == "open"


def test_you_can_only_report_people_you_can_see(app, alice, cara):
    assert alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Cara"), "reason": "spam"}).status_code == 404
    assert alice.post("/api/reports", json={"targetType": "user", "targetId": 99999, "reason": "spam"}).status_code == 404
    assert alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Alice"), "reason": "spam"}).status_code == 404  # not yourself
    lg = make_league(cara)
    assert alice.post("/api/reports", json={"targetType": "league", "targetId": lg["id"], "reason": "abuse"}).status_code == 404  # not a member
    assert count(app, Report) == 0


def test_reports_are_validated_and_deduplicated(app, alice, bob):
    befriend(alice, bob)
    body = {"targetType": "user", "targetId": uid(app, "Bob"), "reason": "cheating"}
    assert alice.post("/api/reports", json={**body, "reason": "made up"}).status_code == 422
    assert alice.post("/api/reports", json={**body, "targetType": "score"}).status_code == 422
    assert alice.post("/api/reports", json={**body, "note": "x" * 501}).status_code == 422
    assert alice.post("/api/reports", json=body).json()["duplicate"] is False
    assert alice.post("/api/reports", json=body).json()["duplicate"] is True
    assert count(app, Report) == 1


def test_reporting_is_rate_limited(app, alice, bob):
    befriend(alice, bob)
    lgs = [make_league(alice, f"L{i}") for i in range(10)]
    codes = [alice.post("/api/reports", json={"targetType": "league", "targetId": lg["id"], "reason": "spam"}).status_code for lg in lgs]
    assert codes == [200] * 10
    assert alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Bob"), "reason": "spam"}).status_code == 429


def test_admin_resolves_reports_once(app, alice, bob, boss):
    befriend(alice, bob)
    alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Bob"), "reason": "abuse"})
    rid = boss.get("/api/admin/reports").json()["items"][0]["id"]
    assert boss.post(f"/api/admin/reports/{rid}/resolve", json={"status": "bogus"}).status_code == 422
    assert boss.post(f"/api/admin/reports/{rid}/resolve", json={"status": "actioned", "note": "warned them"}).status_code == 200
    assert boss.post(f"/api/admin/reports/{rid}/resolve", json={"status": "dismissed"}).status_code == 409
    assert boss.get("/api/admin/reports").json()["items"] == []
    done = boss.get("/api/admin/reports?status=actioned").json()["items"]
    assert done[0]["handlerNote"] == "warned them"
    with app.state.Session() as s:
        assert [a.action for a in s.scalars(select(AuditLog))] == ["report.resolve"]


def test_a_reported_player_never_sees_who_reported_them(app, alice, bob):
    befriend(alice, bob)
    alice.post("/api/reports", json={"targetType": "user", "targetId": uid(app, "Bob"), "reason": "abuse"})
    assert bob.get("/api/me").json()["user"].keys() == {"id", "name", "email", "picture", "friendCode", "isGuest", "isAdmin"}
    assert bob.get("/api/admin/reports").status_code == 403


# --- export -------------------------------------------------------------------------------------

def test_export_has_my_data_and_nothing_private_about_others(app, alice, bob):
    befriend(alice, bob)
    add_score(app, "Alice", "westerndle", 70, True)
    add_score(app, "Bob", "westerndle", 30, True)
    data = alice.get("/api/me/export").json()
    assert data["account"]["email"] == "alice@dev.local" and [s["points"] for s in data["scores"]] == [70]
    assert data["friends"][0]["name"] == "Bob"
    text = str(data)
    assert "bob@dev.local" not in text and bob.get("/api/friends").json()["code"] not in text
    assert TestClient(app).get("/api/me/export").status_code == 401


# --- deletion -----------------------------------------------------------------------------------

def test_deleting_needs_the_exact_confirmation(app, alice):
    for body in ({"confirm": "delete"}, {"confirm": ""}, {}):
        assert alice.post("/api/me/delete", json=body).status_code == 422
    assert alice.get("/api/me").json()["user"]["name"] == "Alice"


def test_deleting_an_account_removes_everything_that_points_at_it(app, alice, bob, boss):
    befriend(alice, bob)
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    add_score(app, "Alice", "westerndle", 70, True)
    alice.post("/api/arcade/dummy-arcade/runs")
    alice.get("/api/games/dummy-verified/play")
    alice.post("/api/blocks", json={"userId": uid(app, "Bob")})
    alice_id = uid(app, "Alice")
    with app.state.Session() as s, s.begin():
        s.add(ImportedStats(user_id=alice_id, payload={"daily": {}}))
    bob.post("/api/reports", json={"targetType": "user", "targetId": alice_id, "reason": "spam"})   # about Alice: should go
    boss_report = {"targetType": "league", "targetId": lg["id"], "reason": "other"}
    alice.post("/api/reports", json=boss_report)                                                      # by Alice: stays, anonymised

    assert alice.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    assert alice.get("/api/me").json()["user"] is None
    for model, col in ((Score, Score.user_id), (ArcadeRun, ArcadeRun.user_id), (GameSession, GameSession.user_id), (LoginSession, LoginSession.user_id),
                       (ImportedStats, ImportedStats.user_id), (LeagueMember, LeagueMember.user_id)):
        assert count(app, model, col == alice_id) == 0, model
    assert count(app, User, User.id == alice_id) == 0
    assert count(app, Friendship) == 0 and count(app, Block) == 0
    assert bob.get("/api/friends").json()["friends"] == []
    with app.state.Session() as s:
        remaining = list(s.scalars(select(Report)))
        assert [(r.target_type, r.reporter_id) for r in remaining] == [("league", None)]   # theirs kept, with no name on it
        assert "account.delete" in [a.action for a in s.scalars(select(AuditLog))]
        assert s.scalar(select(League).where(League.owner_id == alice_id)) is None
        owner = s.get(League, lg["id"]).owner_id
        assert owner == uid(app, "Bob")   # the league carries on under the remaining member


def test_a_league_with_nobody_else_is_deleted_with_its_owner(app, alice):
    make_league(alice)
    alice.post("/api/me/delete", json={"confirm": "DELETE"})
    assert count(app, League) == 0 and count(app, LeagueMember) == 0


def test_deleting_one_account_leaves_everyone_else_alone(app, alice, bob):
    add_score(app, "Bob", "westerndle", 30, True)
    alice.post("/api/me/delete", json={"confirm": "DELETE"})
    assert count(app, Score) == 1 and bob.get("/api/me").json()["user"]["name"] == "Bob"


def test_signing_in_again_after_deleting_starts_fresh(app, alice):
    add_score(app, "Alice", "westerndle", 70, True)
    old = uid(app, "Alice")
    alice.post("/api/me/delete", json={"confirm": "DELETE"})
    again = login(app, "Alice")
    assert old is not None and again.get("/api/me/scores").json() == []


def test_a_suspended_player_can_still_download_and_delete_their_data(app, alice, boss):
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "testing suspension"})
    assert alice.get("/api/me/export").status_code == 200
    assert alice.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    assert count(app, User, User.name == "Alice") == 0


def test_a_guest_can_delete_their_data_too(app, client):
    g = TestClient(app)
    g.post("/api/auth/guest")
    assert g.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    assert count(app, User, User.is_guest.is_(True)) == 0


def test_cross_site_deletion_is_refused(app, alice):
    r = alice.post("/api/me/delete", json={"confirm": "DELETE"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403 and alice.get("/api/me").json()["user"] is not None


def test_an_admin_who_deletes_their_account_keeps_the_audit_trail_but_loses_their_name_on_it(app, boss, alice):
    boss.post(f"/api/admin/users/{uid(app, 'Alice')}/ban", json={"reason": "a clear reason"})
    boss_id = uid(app, "Boss")
    assert boss.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    with app.state.Session() as s:
        rows = list(s.scalars(select(AuditLog).order_by(AuditLog.id)))
        assert [a.action for a in rows] == ["user.ban", "account.delete"]
        assert all(a.actor_id is None for a in rows) and boss_id not in {a.actor_id for a in rows}
