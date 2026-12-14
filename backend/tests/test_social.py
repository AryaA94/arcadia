"""Notifications, friendly challenges and the activity feed: server-generated, friends only, blocks honoured."""

from datetime import timedelta

import pytest
from conftest import login
from sqlalchemy import func, select, update
from test_leagues import app_today
from test_progress import play_number_hunt, put
from test_safety import befriend, boss, cara, count, uid  # noqa: F401  (signed-in clients used here too)

from app.db import Challenge, Notification
from app.social import MAX_NOTIFICATIONS, notify

G = "dummy-verified"


def kinds(c):
    return [n["kind"] for n in c.get("/api/notifications").json()["items"]]


def challenge(a, b_app_uid, game=G):
    return a.post("/api/challenges", json={"userId": b_app_uid, "game": game})


@pytest.fixture()
def friends(app, alice, bob):
    befriend(alice, bob)
    return alice, bob


# --- notifications -------------------------------------------------------------------------------------------------


def test_friend_requests_and_acceptances_notify(app, alice, bob):
    code = bob.get("/api/friends").json()["code"]
    alice.post("/api/friends/request", json={"code": code})
    n = bob.get("/api/notifications").json()
    assert n["unread"] == 1 and n["items"][0]["kind"] == "friend_request" and n["items"][0]["data"]["name"] == "Alice"
    fid = bob.get("/api/friends").json()["incoming"][0]["friendshipId"]
    bob.post(f"/api/friends/{fid}/accept")
    assert kinds(alice) == ["friend_accepted"]
    assert alice.get("/api/notifications/unread-count").json() == {"unread": 1}


def test_mark_read_only_touches_your_own(app, friends):
    alice, bob = friends
    with app.state.Session() as s, s.begin():
        notify(s, uid(app, "Alice"), "achievement", name="x")
        notify(s, uid(app, "Bob"), "achievement", name="y")
    ids = [n["id"] for n in bob.get("/api/notifications").json()["items"]]
    assert alice.post("/api/notifications/read", json={"ids": ids}).json() == {"marked": 0}  # not hers
    assert bob.get("/api/notifications/unread-count").json()["unread"] == len(ids)
    assert bob.post("/api/notifications/read", json={"ids": ids[:1]}).json() == {"marked": 1}
    assert bob.post("/api/notifications/read", json={}).json()["marked"] == len(ids) - 1
    assert bob.get("/api/notifications/unread-count").json()["unread"] == 0
    assert alice.get("/api/notifications/unread-count").json()["unread"] > 0


def test_notifications_are_capped_and_paged(app, alice):
    me = uid(app, "Alice")
    with app.state.Session() as s, s.begin():
        for i in range(MAX_NOTIFICATIONS + 5):
            notify(s, me, "achievement", name=f"a{i}")
    assert count(app, Notification, Notification.user_id == me) == MAX_NOTIFICATIONS
    page = alice.get("/api/notifications?limit=50&page=2").json()
    assert page["total"] == MAX_NOTIFICATIONS and page["pages"] == 4 and len(page["items"]) == 50
    assert alice.get("/api/notifications").json()["items"][0]["data"]["name"] == f"a{MAX_NOTIFICATIONS + 4}"


def test_notifications_need_a_signed_in_member(app, client):
    assert client.get("/api/notifications").status_code == 401
    assert client.get("/api/notifications/unread-count").status_code == 401
    client.post("/api/auth/guest")
    assert client.get("/api/notifications").status_code in (401, 403)
    assert client.get("/api/notifications/unread-count").json() == {"unread": 0}
    assert client.post("/api/notifications/read", json={}).status_code in (401, 403)


def test_an_achievement_notifies_its_owner(app, alice):
    play_number_hunt(alice)
    n = [x for x in alice.get("/api/notifications").json()["items"] if x["kind"] == "achievement"]
    assert {x["data"]["achievement"] for x in n} >= {"First steps", "First hunt"}


# --- challenges ----------------------------------------------------------------------------------------------------


def test_challenges_are_friends_only_and_verified_games_only(app, alice, bob, cara):
    assert challenge(alice, uid(app, "Bob")).status_code == 404  # not friends yet
    befriend(alice, bob)
    assert challenge(alice, uid(app, "Bob"), "dummy-arcade").status_code == 422  # unverified scores
    assert challenge(alice, uid(app, "Bob"), "no-such-game").status_code == 404
    assert challenge(alice, uid(app, "Alice")).status_code == 404
    assert challenge(alice, uid(app, "Cara")).status_code == 404
    assert challenge(alice, 99999).status_code == 404
    r = challenge(alice, uid(app, "Bob"))
    assert r.status_code == 200 and r.json()["status"] == "pending" and r.json()["opponent"]["name"] == "Bob"
    assert challenge(alice, uid(app, "Bob")).status_code == 409  # one at a time per pair and game
    assert challenge(bob, uid(app, "Alice")).status_code == 409  # either direction


def test_guests_cannot_challenge(app, client, bob):
    client.post("/api/auth/guest")
    assert challenge(client, uid(app, "Bob")).status_code in (401, 403)


def test_the_challenged_player_is_notified_and_can_accept_or_decline(app, friends):
    alice, bob = friends
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    assert "challenge_received" in kinds(bob)
    assert alice.post(f"/api/challenges/{cid}/accept").status_code == 404  # only the challenged can answer
    listing = bob.get("/api/challenges").json()
    assert [c["id"] for c in listing["incoming"]] == [cid] and listing["active"] == []
    assert [c["id"] for c in alice.get("/api/challenges").json()["active"]] == [cid]  # waiting, from her side
    assert bob.post(f"/api/challenges/{cid}/accept").json()["status"] == "accepted"
    assert bob.post(f"/api/challenges/{cid}/accept").status_code == 409
    assert bob.post(f"/api/challenges/{cid}/decline").status_code == 409
    assert alice.post(f"/api/challenges/{cid}/decline").status_code == 404


def test_declining_removes_it_and_allows_a_new_one(app, friends):
    alice, bob = friends
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    assert bob.post(f"/api/challenges/{cid}/decline").status_code == 200
    assert bob.get("/api/challenges").json() == {"incoming": [], "active": [], "finished": []}
    assert challenge(alice, uid(app, "Bob")).status_code == 200


def test_the_challenger_can_cancel(app, friends):
    alice, bob = friends
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    assert bob.delete(f"/api/challenges/{cid}").status_code == 404
    assert alice.delete(f"/api/challenges/{cid}").status_code == 200
    assert alice.delete(f"/api/challenges/{cid}").status_code == 409
    assert bob.post(f"/api/challenges/{cid}/accept").status_code == 409


def accepted(app, alice, bob, game=G):
    cid = challenge(alice, uid(app, "Bob"), game).json()["id"]
    assert bob.post(f"/api/challenges/{cid}/accept").status_code == 200
    return cid


def test_the_higher_verified_score_that_day_wins_and_both_are_told(app, friends):
    alice, bob = friends
    cid = accepted(app, alice, bob)
    put(app, "Alice", G, 80)
    assert alice.get("/api/challenges").json()["active"][0]["status"] == "accepted"  # waiting for Bob
    put(app, "Bob", G, 60)
    done = alice.get("/api/challenges").json()["finished"][0]
    assert done["id"] == cid and done["outcome"] == "won" and (done["yourPoints"], done["theirPoints"]) == (80, 60)
    assert bob.get("/api/challenges").json()["finished"][0]["outcome"] == "lost"
    assert "challenge_result" in kinds(alice) and "challenge_result" in kinds(bob)
    res = next(n for n in alice.get("/api/notifications").json()["items"] if n["kind"] == "challenge_result")
    assert res["data"]["outcome"] == "won" and res["data"]["opponent"] == "Bob"


def test_playing_for_real_settles_the_challenge_at_once(app, friends):
    alice, bob = friends
    accepted(app, alice, bob)
    play_number_hunt(alice)
    assert bob.get("/api/challenges").json()["finished"] == []
    play_number_hunt(bob)  # this result is what completes it: no listing needed to trigger the settle
    with app.state.Session() as s:
        c = s.scalar(select(Challenge))
        assert c.status == "done" and c.challenger_points > 0 and c.challenged_points > 0
    assert kinds(alice).count("challenge_result") == 1


def test_a_tie_has_no_winner(app, friends):
    alice, bob = friends
    accepted(app, alice, bob)
    put(app, "Alice", G, 70)
    put(app, "Bob", G, 70)
    assert alice.get("/api/challenges").json()["finished"][0]["outcome"] == "tie"


def test_unverified_or_invalidated_scores_do_not_count(app, friends, boss):
    alice, bob = friends
    accepted(app, alice, bob)
    put(app, "Alice", G, 90, verified=False)
    put(app, "Bob", G, 50)
    assert alice.get("/api/challenges").json()["finished"] == []  # Alice has no verified score yet
    put(app, "Alice", G, 40, key="real")
    assert alice.get("/api/challenges").json()["finished"][0]["outcome"] == "lost"


def test_already_having_played_today_counts_when_you_accept(app, friends):
    alice, bob = friends
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    put(app, "Alice", G, 55)
    put(app, "Bob", G, 75)
    assert bob.post(f"/api/challenges/{cid}/accept").json()["outcome"] == "won"


def test_an_unanswered_window_expires_and_cannot_be_accepted(app, friends):
    alice, bob = friends
    old = app_today() - timedelta(days=3)
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    with app.state.Session() as s, s.begin():
        s.execute(update(Challenge).values(day=old))
    assert bob.post(f"/api/challenges/{cid}/accept").status_code == 410


def test_an_accepted_challenge_expires_when_someone_never_plays(app, friends):
    alice, bob = friends
    cid = accepted(app, alice, bob)
    put(app, "Alice", G, 50, on=app_today() - timedelta(days=3))
    with app.state.Session() as s, s.begin():
        s.execute(update(Challenge).values(day=app_today() - timedelta(days=3)))
    fin = alice.get("/api/challenges").json()["finished"][0]
    assert fin["id"] == cid and fin["status"] == "expired" and fin["outcome"] is None
    assert fin["yourPoints"] == 50 and fin["theirPoints"] is None
    assert bob.get("/api/challenges").json()["finished"][0]["status"] == "expired"


def test_unfriending_and_blocking_cancel_open_challenges(app, friends, cara):
    alice, bob = friends
    accepted(app, alice, bob)
    fid = alice.get("/api/friends").json()["friends"][0]["friendshipId"]
    assert alice.delete(f"/api/friends/{fid}").status_code == 200
    with app.state.Session() as s:
        assert s.scalar(select(Challenge.status)) == "cancelled"
    assert alice.get("/api/challenges").json()["active"] == []
    befriend(alice, bob)
    cid = challenge(alice, uid(app, "Bob")).json()["id"]
    lg = alice.post("/api/leagues", json={"name": "L"}).json()
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    assert alice.post("/api/blocks", json={"userId": uid(app, "Bob")}).status_code == 200
    assert bob.post(f"/api/challenges/{cid}/accept").status_code == 409


def test_open_challenges_are_limited(app, alice):
    me = uid(app, "Alice")
    friends_ = []
    for i in range(11):
        c = login(app, f"Pal{i}")
        befriend(alice, c)
        c.pal = f"Pal{i}"
        friends_.append(c)
    for c in friends_[:10]:
        assert challenge(alice, uid(app, c.pal)).status_code == 200
    last = challenge(alice, uid(app, friends_[10].pal))
    assert last.status_code == 429 and count(app, Challenge, Challenge.challenger_id == me) == 10
    for c in friends_:
        c.__exit__(None, None, None)


def test_challenge_endpoints_are_rate_limited(app, friends):
    alice, bob = friends
    codes = {challenge(alice, uid(app, "Bob")).status_code for _ in range(40)}
    assert 429 in codes


# --- activity feed -------------------------------------------------------------------------------------------------


def test_the_feed_shows_friends_verified_activity_only(app, friends, cara):
    alice, bob = friends
    put(app, "Bob", G, 77)
    put(app, "Bob", "dummy-arcade", 99, verified=False)
    put(app, "Cara", G, 88)  # not a friend
    play_number_hunt(bob)
    items = alice.get("/api/feed").json()["items"]
    assert items and {i["name"] for i in items} == {"Bob"}
    assert {i["kind"] for i in items} == {"score", "achievement"}
    assert all(i.get("game", G) == G for i in items) and 99 not in [i.get("points") for i in items]
    assert cara.get("/api/feed").json()["items"] == []  # Cara has no friends
    assert all(set(i) <= {"kind", "userId", "name", "picture", "game", "gameName", "points", "achievement", "at"} for i in items)  # no emails, no ids beyond the user id


def test_turning_sharing_off_hides_you_from_friends_feeds(app, friends):
    alice, bob = friends
    put(app, "Bob", G, 77)
    assert alice.get("/api/feed").json()["items"]
    assert bob.get("/api/me/settings").json() == {"shareActivity": True}
    assert bob.put("/api/me/settings", json={"shareActivity": False}).json() == {"shareActivity": False}
    assert alice.get("/api/feed").json()["items"] == []
    assert bob.put("/api/me/settings", json={"shareActivity": True}).status_code == 200
    assert alice.get("/api/feed").json()["items"]


def test_blocked_and_unfriended_people_leave_the_feed(app, friends):
    alice, bob = friends
    put(app, "Bob", G, 77)
    fid = alice.get("/api/friends").json()["friends"][0]["friendshipId"]
    alice.delete(f"/api/friends/{fid}")
    assert alice.get("/api/feed").json()["items"] == []


def test_old_activity_drops_out_of_the_feed(app, friends):
    alice, bob = friends
    put(app, "Bob", G, 77, on=app_today() - timedelta(days=30))
    with app.state.Session() as s, s.begin():
        from app.db import Score

        s.execute(update(Score).values(created_at=Score.created_at - timedelta(days=30)))
    assert alice.get("/api/feed").json()["items"] == []


def test_settings_need_a_member_and_validate(app, client, alice):
    assert alice.put("/api/me/settings", json={"shareActivity": "maybe"}).status_code == 422
    assert alice.put("/api/me/settings", json={}).status_code == 422
    assert client.get("/api/me/settings").status_code == 401


# --- account export and deletion -----------------------------------------------------------------------------------


def test_export_includes_and_deletion_removes_social_data(app, friends):
    alice, bob = friends
    accepted(app, alice, bob)
    put(app, "Alice", G, 80)
    put(app, "Bob", G, 60)
    alice.get("/api/challenges")
    ex = alice.get("/api/me/export").json()
    assert ex["notifications"] and ex["challenges"] and ex["shareActivity"] is True
    assert ex["challenges"][0]["against"] == "Bob" and ex["challenges"][0]["yourPoints"] == 80
    assert "@" not in str(ex["challenges"]) and "@" not in str(ex["notifications"])

    assert alice.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    assert count(app, Challenge) == 0
    me = uid(app, "Bob")
    with app.state.Session() as s:
        assert s.scalar(select(func.count()).select_from(Notification).where(Notification.user_id == me, Notification.kind == "challenge_result")) == 0  # what Alice caused leaves Bob's inbox
    assert bob.get("/api/challenges").json() == {"incoming": [], "active": [], "finished": []}
    assert bob.get("/api/feed").json()["items"] == []
