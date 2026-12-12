import json
from datetime import date

import pytest
from sqlalchemy import select

from app.db import Score
from conftest import login


def scores(app, **where):
    with app.state.Session() as s:
        return list(s.scalars(select(Score)))


# --- verified (server-scored) ---------------------------------------------------------

def secret_for(app, key="dummy-verified"):
    """The server-held answer. Tests are allowed to peek; the API never shows it."""
    from sqlalchemy import select
    from app.db import GameSession
    with app.state.Session() as s:
        return s.scalar(select(GameSession)).state["secret"]


def test_verified_game_win_scores_server_side(app, alice):
    view = alice.get("/api/games/dummy-verified/play").json()["view"]
    assert view["status"] == "playing" and "answer" not in view and "secret" not in json.dumps(view)
    secret = secret_for(app)
    r = alice.post("/api/games/dummy-verified/act", json={"action": {"value": secret}})
    assert r.status_code == 200 and r.json()["view"]["status"] == "won" and r.json()["done"] is True
    (row,) = scores(app)
    assert row.verified is True and row.raw == 7 and row.points == 100 and row.game_key == "dummy-verified"


def test_verified_game_loss_scores_zero_and_further_moves_refused(app, alice):
    alice.get("/api/games/dummy-verified/play")
    secret = secret_for(app)
    wrong = [n for n in range(1, 100) if n != secret][:7]
    for n in wrong:
        r = alice.post("/api/games/dummy-verified/act", json={"action": {"value": n}})
        assert r.status_code == 200
    assert r.json()["view"]["status"] == "lost" and r.json()["view"]["answer"] == secret
    (row,) = scores(app)
    assert row.points == 0 and row.verified
    assert alice.post("/api/games/dummy-verified/act", json={"action": {"value": secret}}).status_code == 409
    assert len(scores(app)) == 1


@pytest.mark.parametrize("value", [0, 101, "7", 3.5, None, True])
def test_verified_game_rejects_bad_input(alice, value):
    assert alice.post("/api/games/dummy-verified/act", json={"action": {"value": value}}).status_code == 400


def test_one_game_per_player_per_day_and_state_is_per_player(app, alice, bob):
    alice.get("/api/games/dummy-verified/play")
    bob.get("/api/games/dummy-verified/play")
    with app.state.Session() as s:
        from app.db import GameSession
        assert s.query(GameSession).count() == 2
    alice.get("/api/games/dummy-verified/play")
    with app.state.Session() as s:
        assert s.query(GameSession).count() == 2


def test_progress_survives_reload(alice):
    alice.get("/api/games/dummy-verified/play")
    alice.post("/api/games/dummy-verified/act", json={"action": {"value": 50}})
    assert len(alice.get("/api/games/dummy-verified/play").json()["view"]["guesses"]) == 1


def test_sandboxed_game_has_no_verified_endpoints(alice):
    assert alice.get("/api/games/dummy-arcade/play").status_code == 404
    assert alice.post("/api/arcade/dummy-verified/runs").status_code == 404


def test_westerndle_plays_end_to_end(app, alice):
    view = alice.get("/api/games/westerndle/play").json()["view"]
    assert view["maxGuesses"] == 7 and view["clues"][0]["value"]  # the type clue is free
    info = alice.get("/api/games/westerndle/info").json()
    assert len(info["buildings"]) == 61
    from app.db import GameSession
    with app.state.Session() as s:
        answer = s.scalar(select(GameSession)).state["answer"]
    wrong = next(b["id"] for b in info["buildings"] if b["id"] != answer)
    v = alice.post("/api/games/westerndle/act", json={"action": {"type": "guess", "buildingId": wrong}}).json()["view"]
    assert v["guesses"][0]["correct"] is False and "answer" not in v
    assert alice.post("/api/games/westerndle/act", json={"action": {"type": "guess", "buildingId": wrong}}).status_code == 400
    assert alice.post("/api/games/westerndle/act", json={"action": {"type": "guess", "buildingId": "nope"}}).status_code == 400
    v = alice.post("/api/games/westerndle/act", json={"action": {"type": "guess", "buildingId": answer}}).json()
    assert v["done"] and v["view"]["status"] == "won" and v["view"]["answer"]["id"] == answer
    (row,) = scores(app)
    assert row.game_key == "westerndle" and row.raw == 6 and row.points == round(6 / 7 * 100) and row.verified


def test_westerndle_schedule_is_deterministic_and_has_no_repeats_in_a_cycle():
    from app.registry import load_registry
    from conftest import ROOT
    mod = load_registry(ROOT / "games").games["westerndle"].module
    days = [date.fromordinal(date(2026, 9, 1).toordinal() + i) for i in range(54)]
    ids = [mod.daily_answer_id(d, "s") for d in days]
    assert len(set(ids)) == 54 and ids == [mod.daily_answer_id(d, "s") for d in days]


# --- sandboxed (unverified) -------------------------------------------------------------

def run(c, key="dummy-arcade"):
    return c.post(f"/api/arcade/{key}/runs").json()["runId"]


@pytest.fixture()
def no_min_time(app):
    app.state.registry.games["dummy-arcade"] = app.state.registry.games["dummy-arcade"].__class__(
        **{**app.state.registry.games["dummy-arcade"].__dict__, "min_seconds": 0})


def test_sandboxed_score_is_stored_unverified(app, alice, no_min_time):
    rid = run(alice)
    r = alice.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": 30})
    assert r.status_code == 200 and r.json() == {"accepted": True, "points": 50, "verified": False}
    (row,) = scores(app)
    assert row.verified is False and row.raw == 30 and row.play_key == rid


def test_a_run_takes_one_score_only(alice, no_min_time):
    rid = run(alice)
    assert alice.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": 10}).status_code == 200
    assert alice.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": 60}).status_code == 409


@pytest.mark.parametrize("raw", [-1, 61, 1e9])
def test_out_of_range_scores_rejected(alice, no_min_time, raw):
    rid = run(alice)
    assert alice.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": raw}).status_code == 422


def test_scores_that_arrive_too_fast_are_rejected(alice):
    rid = run(alice)  # the game declares a 9 second minimum
    assert alice.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": 20}).status_code == 422


def test_cannot_use_someone_elses_run(alice, bob, no_min_time):
    rid = run(alice)
    assert bob.post(f"/api/arcade/dummy-arcade/runs/{rid}/score", json={"raw": 20}).status_code == 404


def test_run_for_another_game_is_refused(alice, no_min_time):
    assert alice.post("/api/arcade/dummy-arcade/runs/nonexistent/score", json={"raw": 5}).status_code == 404


def test_catalogue_status_per_player(alice, no_min_time):
    by_key = lambda: {g["key"]: g for g in alice.get("/api/games").json()["games"]}
    assert by_key()["dummy-verified"]["status"]["state"] == "new"
    alice.get("/api/games/dummy-verified/play")
    assert by_key()["dummy-verified"]["status"]["state"] == "playing"
    alice.post(f"/api/arcade/dummy-arcade/runs/{run(alice)}/score", json={"raw": 30})
    st = by_key()["dummy-arcade"]["status"]
    assert st["best"] == 50 and st["plays"] == 1 and st["verified"] is False
