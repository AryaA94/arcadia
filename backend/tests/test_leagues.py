import datetime as dt
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.db import Score, User
from app.leagues import standings


def app_today():
    """The app's own 'today' (it follows ARCADIA_TZ, not the machine's clock, which can be a day ahead or behind)."""
    return dt.datetime.now(tz=ZoneInfo("America/Toronto")).date()


def add_score(app, name, game, points, verified, on=None, play_key=None):
    on = on or app_today()
    with app.state.Session() as s, s.begin():
        u = s.scalar(select(User).where(User.name == name))
        s.add(Score(user_id=u.id, game_key=game, play_key=play_key or f"{game}-{on}-{points}-{verified}", played_on=on, raw=points, points=points, verified=verified))


def make_league(c, name="Lab"):
    return c.post("/api/leagues", json={"name": name}).json()


def test_create_join_and_standings(app, alice, bob):
    lg = make_league(alice)
    assert len(lg["code"]) == 6
    assert bob.post("/api/leagues/join", json={"code": lg["code"].lower()}).status_code == 200
    add_score(app, "Alice", "westerndle", 80, True)
    add_score(app, "Bob", "westerndle", 90, True)
    s = alice.get(f"/api/leagues/{lg['id']}?period=today").json()["standings"]
    assert [(r["name"], r["points"], r["rank"]) for r in s] == [("Bob", 90, 1), ("Alice", 80, 2)]
    assert [r["isYou"] for r in s] == [False, True]


def test_unverified_scores_never_count_in_leagues(app, alice, bob):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    add_score(app, "Alice", "westerndle", 50, True)
    add_score(app, "Bob", "dummy-arcade", 100, False)  # a perfect browser-game score
    for period in ("today", "week", "all"):
        s = alice.get(f"/api/leagues/{lg['id']}?period={period}").json()["standings"]
        by = {r["name"]: r for r in s}
        assert by["Bob"]["points"] == 0 and by["Bob"]["plays"] == 0, period
        assert by["Alice"]["points"] == 50 and s[0]["name"] == "Alice"


def test_best_score_per_game_per_day_counts_once(app, alice):
    lg = make_league(alice)
    add_score(app, "Alice", "g1", 40, True, play_key="a")
    add_score(app, "Alice", "g1", 70, True, play_key="b")  # same game, same day: only the best
    add_score(app, "Alice", "g2", 10, True)
    s = alice.get(f"/api/leagues/{lg['id']}?period=today").json()["standings"]
    assert s[0]["points"] == 80 and s[0]["plays"] == 2


def test_periods_filter_by_date(app, alice):
    lg = make_league(alice)
    today = app_today()
    add_score(app, "Alice", "g1", 60, True, on=today)
    add_score(app, "Alice", "g1", 25, True, on=today - dt.timedelta(days=40))
    pts = lambda p: alice.get(f"/api/leagues/{lg['id']}?period={p}").json()["standings"][0]["points"]  # noqa: E731
    assert (pts("today"), pts("all")) == (60, 85)


def test_ties_share_a_rank():
    class U:  # standings only needs these fields
        def __init__(self, i, n): self.id, self.name, self.email, self.picture = i, n, f"{n}@x", None
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.db import Base
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng)
    with Session(eng) as s:
        rows = standings(s, [U(1, "a"), U(2, "b"), U(3, "c")], None)
        assert [r["rank"] for r in rows] == [1, 1, 1]


def test_only_members_see_a_league(alice, bob):
    lg = make_league(alice)
    assert bob.get(f"/api/leagues/{lg['id']}").status_code == 404
    assert bob.get("/api/leagues/9999").status_code == 404


def test_bad_join_code_and_leaving(alice, bob):
    assert bob.post("/api/leagues/join", json={"code": "ZZZZZZ"}).status_code == 404
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    bob.post(f"/api/leagues/{lg['id']}/leave")
    assert bob.get("/api/leagues").json() == []
    alice.post(f"/api/leagues/{lg['id']}/leave")  # last member leaves, the league goes
    assert alice.get("/api/leagues").json() == []


def test_owner_passes_on_when_they_leave(alice, bob):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    alice.post(f"/api/leagues/{lg['id']}/leave")
    assert bob.get(f"/api/leagues/{lg['id']}").json()["isOwner"] is True


def test_friend_request_flow(app, alice, bob):
    code_b = bob.get("/api/me").json()["user"]["friendCode"]
    assert alice.post("/api/friends/request", json={"code": code_b}).json() == {"status": "sent"}
    assert alice.post("/api/friends/request", json={"code": code_b}).status_code == 409
    inc = bob.get("/api/friends").json()["incoming"]
    assert [p["name"] for p in inc] == ["Alice"]
    assert alice.post(f"/api/friends/{inc[0]['friendshipId']}/accept").status_code == 404  # only the addressee can accept
    assert bob.post(f"/api/friends/{inc[0]['friendshipId']}/accept").status_code == 200
    add_score(app, "Alice", "westerndle", 70, True)
    add_score(app, "Alice", "dummy-arcade", 100, False)
    f = bob.get("/api/friends").json()["friends"]
    assert f[0]["name"] == "Alice" and f[0]["todayPoints"] == 70  # unverified excluded here too


def test_mutual_requests_complete_each_other_and_self_add_refused(alice, bob):
    code_a, code_b = (c.get("/api/me").json()["user"]["friendCode"] for c in (alice, bob))
    assert alice.post("/api/friends/request", json={"code": code_a}).status_code == 422
    assert alice.post("/api/friends/request", json={"code": "NOPE12"}).status_code == 404
    alice.post("/api/friends/request", json={"code": code_b})
    assert bob.post("/api/friends/request", json={"code": code_a}).json() == {"status": "accepted"}
    fid = alice.get("/api/friends").json()["friends"][0]["friendshipId"]
    assert alice.delete(f"/api/friends/{fid}").status_code == 200
    assert bob.get("/api/friends").json()["friends"] == []


def test_profile_scores_and_stats(app, alice, bob):
    add_score(app, "Alice", "westerndle", 70, True)
    add_score(app, "Alice", "dummy-arcade", 40, False)
    add_score(app, "Bob", "westerndle", 99, True)
    mine = alice.get("/api/me/scores").json()
    assert sorted((r["game"], r["verified"]) for r in mine) == [("dummy-arcade", False), ("westerndle", True)]
    assert alice.get("/api/me/stats").json()["verifiedPlays"] == 1
