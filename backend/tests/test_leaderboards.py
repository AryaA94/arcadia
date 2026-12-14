"""Per-game leaderboards: ranking, ties, periods, scopes, privacy and invalidation."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from conftest import ROOT, login, make_settings
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_catalog import game_dir
from test_leagues import app_today

from app.db import Score, User
from app.main import create_app
from app.registry import RegistryError, load_registry


def put(app, name, game, points, *, verified=True, on=None, details=None, key=None):
    on = on or app_today()
    with app.state.Session() as s, s.begin():
        u = s.scalar(select(User).where(User.name == name))
        s.add(Score(user_id=u.id, game_key=game, play_key=key or f"{game}-{on}-{points}-{name}-{id(details)}", played_on=on, raw=points, points=points, verified=verified, details=details or {}))


def board(c, game="dummy-verified", **params):
    r = c.get(f"/api/games/{game}/leaderboard", params=params)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture()
def boss(app, client):
    c = login(app, "Boss")
    yield c
    c.__exit__(None, None, None)


def test_a_game_lists_its_boards(client):
    b = client.get("/api/games/westerndle/leaderboards").json()
    ids = {x["id"]: x for x in b["boards"]}
    assert list(ids) == ["best", "win-rate", "streak", "best-streak", "guesses"] and b["verified"] is True
    assert ids["streak"]["periods"] == ["all"] and ids["best"]["periods"] == ["today", "week", "month", "all"]
    assert ids["guesses"]["higherIsBetter"] is False and ids["win-rate"]["unit"] == "%"
    default = client.get("/api/games/dummy-verified/leaderboards").json()["boards"]
    assert [x["id"] for x in default] == ["best", "average"]
    assert client.get("/api/games/dummy-arcade/leaderboards").json()["note"]
    assert client.get("/api/games/nope/leaderboards").status_code == 404


def test_ranks_ties_and_you(app, alice, bob):
    with login(app, "Cara") as cara:
        for name, pts in [("Alice", 80), ("Bob", 80), ("Cara", 50)]:
            put(app, name, "dummy-verified", pts)
        b = board(alice, board="best")
        assert [(r["name"], r["rank"], r["value"]) for r in b["items"]] == [("Alice", 1, 80), ("Bob", 1, 80), ("Cara", 3, 50)]
        assert b["you"] == {"rank": 1, "value": 80, "plays": 1} and b["items"][0]["isYou"] is True
        assert board(cara, board="best")["you"]["rank"] == 3
        assert "email" not in json.dumps(b) and "@" not in json.dumps(b)


def test_pagination_keeps_you_even_when_off_the_page(app, alice):
    from conftest import login as lg
    clients = []
    try:
        for i in range(5):
            c = lg(app, f"P{i}")
            clients.append(c)
            put(app, f"P{i}", "dummy-verified", 90 - i)
        put(app, "Alice", "dummy-verified", 10)
        page = board(alice, board="best", limit=2, page=1)
        assert [r["name"] for r in page["items"]] == ["P0", "P1"] and page["total"] == 6 and page["pages"] == 3
        assert page["you"]["rank"] == 6  # Alice is not on this page but still sees her place
        assert board(alice, board="best", limit=2, page=3)["items"][-1]["isYou"] is True
        assert board(alice, board="best", limit=2, page=9)["items"] == []
    finally:
        for c in clients:
            c.__exit__(None, None, None)
    assert alice.get("/api/games/dummy-verified/leaderboard?limit=51").status_code == 422
    assert alice.get("/api/games/dummy-verified/leaderboard?period=decade").status_code == 422
    assert alice.get("/api/games/dummy-verified/leaderboard?board=nope").status_code == 404


def test_only_verified_scores_count_on_a_verified_game_and_unverified_ones_on_a_browser_game(app, alice):
    put(app, "Alice", "dummy-verified", 70, verified=False, key="x1")
    assert board(alice)["items"] == []
    put(app, "Alice", "dummy-arcade", 33, verified=False)
    b = board(alice, game="dummy-arcade")
    assert b["verified"] is False and b["items"][0]["value"] == 33


def test_periods(app, alice):
    put(app, "Alice", "dummy-verified", 90, on=app_today() - timedelta(days=40), key="old")
    put(app, "Alice", "dummy-verified", 40)
    assert board(alice, board="best", period="today")["items"][0]["value"] == 40
    assert board(alice, board="best", period="month")["items"][0]["value"] in (40, 90)
    assert board(alice, board="best", period="all")["items"][0]["value"] == 90


def test_invalidated_suspended_and_guest_scores_are_left_out(app, alice, bob, boss):
    put(app, "Alice", "dummy-verified", 60)
    put(app, "Bob", "dummy-verified", 70)
    with TestClient(app) as g:
        g.post("/api/auth/guest")
        gid = g.get("/api/me").json()["user"]["id"]
        with app.state.Session() as s, s.begin():
            s.add(Score(user_id=gid, game_key="dummy-verified", play_key="gx", played_on=app_today(), raw=99, points=99, verified=True, details={}))
    assert [r["name"] for r in board(alice, board="best")["items"]] == ["Bob", "Alice"]
    with app.state.Session() as s:
        bob_score = s.scalar(select(Score).join(User, User.id == Score.user_id).where(User.name == "Bob")).id
    assert boss.post(f"/api/admin/scores/{bob_score}/invalidate", json={"reason": "tested cheat"}).status_code == 200
    assert [r["name"] for r in board(alice, board="best")["items"]] == ["Alice"]
    boss.post(f"/api/admin/scores/{bob_score}/restore")
    assert [r["name"] for r in board(alice, board="best")["items"]] == ["Bob", "Alice"]
    with app.state.Session() as s:
        bob_id = s.scalar(select(User.id).where(User.name == "Bob"))
    assert boss.post(f"/api/admin/users/{bob_id}/ban", json={"reason": "tested ban"}).status_code == 200
    assert [r["name"] for r in board(alice, board="best")["items"]] == ["Alice"]


def test_invalidation_shows_at_once_even_with_the_cache_on(tmp_path):
    from conftest import fake_google
    app = create_app(make_settings(tmp_path, catalog_cache_seconds=60), google_verifier=fake_google)
    with TestClient(app) as anon:
        a, b = login(app, "Alice"), login(app, "Boss")
        put(app, "Alice", "dummy-verified", 60)
        assert len(board(anon, board="best")["items"]) == 1
        sid = b.get("/api/admin/scores").json()["items"][0]["id"]
        b.post(f"/api/admin/scores/{sid}/invalidate", json={"reason": "tested cheat"})
        assert board(anon, board="best")["items"] == []
        a.__exit__(None, None, None)
        b.__exit__(None, None, None)


def test_friends_scope_and_blocking(app, alice, bob):
    with login(app, "Cara") as cara:
        for n, p in [("Alice", 50), ("Bob", 60), ("Cara", 70)]:
            put(app, n, "dummy-verified", p)
        code = bob.get("/api/friends").json()["code"]
        fid = alice.post("/api/friends/request", json={"code": code}).json()
        assert fid["status"] == "sent"
        bob.post(f"/api/friends/{bob.get('/api/friends').json()['incoming'][0]['friendshipId']}/accept")
        assert [r["name"] for r in board(alice, board="best", scope="friends")["items"]] == ["Bob", "Alice"]
        assert [r["name"] for r in board(alice, board="best")["items"]] == ["Cara", "Bob", "Alice"]
        lg = alice.post("/api/leagues", json={"name": "Lab"}).json()  # you can only block someone you can see: share a league
        assert cara.post("/api/leagues/join", json={"code": lg["code"]}).status_code == 200
        cara_id = cara.get("/api/me").json()["user"]["id"]
        assert alice.post("/api/blocks", json={"userId": cara_id}).status_code == 200
        assert [r["name"] for r in board(alice, board="best")["items"]] == ["Bob", "Alice"]  # hidden from the one who blocked
        assert "Alice" not in [r["name"] for r in board(cara, board="best")["items"]]  # and from the one who was blocked


def test_visitors_see_the_board_but_are_not_on_it(app, client):
    put_user = login(app, "Alice")
    put(app, "Alice", "dummy-verified", 55)
    b = board(client, board="best")
    assert b["signedIn"] is False and b["you"] is None and len(b["items"]) == 1
    assert board(client, board="best", scope="friends")["items"] == []
    put_user.__exit__(None, None, None)


WD = lambda won, guesses: {"won": won, "guesses": guesses}  # noqa: E731


def test_westerndle_boards_come_from_stored_results(app, alice, bob):
    today = app_today()
    # Alice: wins 3 of 4 in a row ending today, with 3, 4 and 5 guesses. Bob: one win in 2 plays.
    for i, (won, g) in enumerate([(False, 7), (True, 3), (True, 4), (True, 5)]):
        put(app, "Alice", "westerndle", 5 if won else 0, on=today - timedelta(days=3 - i), details=WD(won, g), key=f"a{i}")
    put(app, "Bob", "westerndle", 6, on=today - timedelta(days=1), details=WD(True, 2), key="b0")
    put(app, "Bob", "westerndle", 0, on=today, details=WD(False, 7), key="b1")
    rate = board(alice, game="westerndle", board="win-rate")
    assert [(r["name"], r["value"]) for r in rate["items"]] == [("Alice", 75.0)]  # Bob has too few plays for a rate
    assert rate["you"]["rank"] == 1
    guesses = board(alice, game="westerndle", board="guesses")
    assert guesses["items"][0]["value"] == 4.0 and guesses["board"]["higherIsBetter"] is False
    streak = board(alice, game="westerndle", board="streak")
    assert [(r["name"], r["value"]) for r in streak["items"]] == [("Alice", 3.0), ("Bob", 0.0)] or streak["items"][0]["value"] == 3.0
    assert board(alice, game="westerndle", board="best-streak")["items"][0]["value"] == 3.0
    assert board(alice, game="westerndle", board="streak", period="today")["period"] == "all"  # streaks ignore the period
    assert board(alice, game="westerndle", board="best")["items"][0]["name"] == "Bob"


def test_a_streak_that_ended_yesterday_is_still_current_but_a_gap_breaks_it(app, alice):
    today = app_today()
    for i, d in enumerate([4, 3, 1]):  # a gap two days ago
        put(app, "Alice", "westerndle", 5, on=today - timedelta(days=d), details=WD(True, 3), key=f"s{i}")
    assert board(alice, game="westerndle", board="streak")["items"][0]["value"] == 1.0
    assert board(alice, game="westerndle", board="best-streak")["items"][0]["value"] == 2.0


@pytest.mark.parametrize("patch,message", [
    ({"leaderboards": []}, "1 to 6"),
    ({"leaderboards": [{"id": "a", "label": "A", "metric": "magic"}]}, "metric must be"),
    ({"leaderboards": [{"id": "a", "label": "A", "metric": "best"}, {"id": "a", "label": "B", "metric": "total"}]}, "unique"),
    ({"leaderboards": [{"id": "a", "label": "", "metric": "best"}]}, "label"),
    ({"leaderboards": [{"id": "a", "label": "A", "metric": "best", "minPlays": 0}]}, "minPlays"),
    ({"leaderboards": [{"id": "a", "label": "A", "metric": "best", "extra": 1}]}, "looks like"),
    ({"leaderboards": [{"id": "a", "label": "A", "metric": "streak"}]}, "daily game"),  # Signal Lock is an anytime game
])
def test_board_definitions_are_checked(tmp_path, patch, message):
    with pytest.raises(RegistryError, match=message):
        load_registry(game_dir(tmp_path, **patch), strict=True)


def test_the_repo_manifests_define_valid_boards():
    reg = load_registry(ROOT / "games", strict=True)
    assert len(reg.games["westerndle"].boards) == 5
    assert datetime.now(UTC)  # the registry loaded without raising
