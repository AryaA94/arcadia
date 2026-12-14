"""Integration API v1: launch code -> session -> one verified result, plus the partner client."""

import json
import shutil
import sys
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from conftest import ROOT, login, make_settings
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from test_leagues import app_today, make_league
from test_partners import KEY, app, report, rows, token_for  # noqa: F401  (the partner-keyed app fixture)

from app.db import PlaySession, Score
from app.main import create_app

sys.path.insert(0, str(ROOT / "sdk"))
from arcadia_partner import ArcadiaError, ArcadiaPartner, code_from_url  # noqa: E402

G = "/api/v1/games/westerndle"


def launch_code(c, game="westerndle"):
    return parse_qs(urlsplit(c.post(f"/api/games/{game}/launch").json()["url"]).query)["arcadia_code"][0]


def partner(app):
    return TestClient(app)


def auth(key=KEY):
    return {"Authorization": f"Bearer {key}"}


def start(app, c):
    """Launch as player `c`, exchange the code as the partner server; returns the session id."""
    r = partner(app).post(f"{G}/sessions", json={"code": launch_code(c)}, headers=auth())
    assert r.status_code == 200, r.text
    return r.json()["sessionId"]


def send(app, sid, raw=6, details=None, key=KEY):
    return partner(app).post(f"{G}/sessions/{sid}/result", json={"raw": raw, "details": details or {}}, headers=auth(key))


def sessions(app):
    with app.state.Session() as s:
        return list(s.scalars(select(PlaySession)))


# --- launch and exchange -------------------------------------------------------------------------------------------


def test_launch_carries_a_one_time_code_next_to_the_old_token(alice):
    url = alice.post("/api/games/westerndle/launch").json()["url"]
    q = parse_qs(urlsplit(url).query)
    assert set(q) == {"arcadia", "arcadia_code"} and len(q["arcadia_code"][0]) >= 24
    assert code_from_url(url) == q["arcadia_code"][0] and code_from_url("https://x.example/?a=1") is None


def test_the_code_is_stored_only_as_a_hash(app, alice):
    code = launch_code(alice)
    (row,) = sessions(app)
    assert code not in (row.code_hash, row.id) and len(row.code_hash) == 64
    assert row.exchanged_at is None


def test_exchanging_gives_a_session_without_private_details(app, alice):
    r = partner(app).post(f"{G}/sessions", json={"code": launch_code(alice)}, headers=auth())
    out = r.json()
    assert r.status_code == 200 and out["game"] == "westerndle" and out["day"] == app_today().isoformat()
    assert out["player"]["name"] == "Alice" and out["player"]["isGuest"] is False
    assert "@" not in json.dumps(out) and "email" not in json.dumps(out)


def test_a_code_works_once(app, alice):
    code = launch_code(alice)
    assert partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth()).status_code == 200
    again = partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth())
    assert again.status_code == 409 and len(sessions(app)) == 1


def test_a_guessed_or_expired_code_is_refused(app, alice):
    assert partner(app).post(f"{G}/sessions", json={"code": "x" * 32}, headers=auth()).status_code == 404
    assert partner(app).post(f"{G}/sessions", json={"code": "short"}, headers=auth()).status_code == 422
    code = launch_code(alice)
    with app.state.Session() as s, s.begin():
        s.execute(update(PlaySession).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    assert partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth()).status_code == 410


def test_every_call_needs_the_games_key(app, alice):
    code = launch_code(alice)
    for key in ("", "wrong", "k" * 31):
        assert partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth(key)).status_code == 401
        assert partner(app).get(G, headers=auth(key)).status_code == 401
    assert partner(app).post(f"{G}/sessions", json={"code": code}).status_code == 401
    assert partner(app).get(G).status_code == 401
    assert sessions(app)[0].exchanged_at is None  # the failed attempts spent nothing


def test_only_partner_games_have_an_api(app, alice):
    for g in ("dummy-verified", "dummy-arcade", "no-such-game"):
        assert partner(app).get(f"/api/v1/games/{g}", headers=auth()).status_code == 404


def test_ping_shows_the_score_rule(app, client):
    r = partner(app).get(G, headers=auth())
    assert r.status_code == 200 and r.json()["game"]["score"]["max"] == 7 and r.json()["game"]["cadence"] == "daily" and r.json()["today"] == app_today().isoformat()


def test_a_banned_player_cannot_start_or_finish_a_session(app, alice):
    from app.db import User

    sid = start(app, alice)
    code = launch_code(alice)
    with app.state.Session() as s, s.begin():
        s.execute(update(User).where(User.name == "Alice").values(banned_at=datetime.now(UTC)))
    assert partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth()).status_code == 403
    assert send(app, sid).status_code == 403
    assert rows(app) == []


# --- results -------------------------------------------------------------------------------------------------------


def test_a_result_becomes_a_verified_score_and_counts_everywhere(app, alice, bob):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    sid = start(app, alice)
    r = send(app, sid, raw=6, details={"guesses": 6})
    assert r.status_code == 200 and r.json() == {"accepted": True, "points": 86, "duplicate": False, "sessionId": sid}
    (row,) = rows(app)
    assert row.verified and row.play_key == app_today().isoformat() and row.details == {"guesses": 6}
    assert alice.get("/api/me/progress").json()["xp"] > 0  # XP and achievements follow from it
    assert [m["points"] for m in alice.get(f"/api/leagues/{lg['id']}").json()["standings"]][0] == 86
    assert partner(app).get(f"{G}/sessions/{sid}", headers=auth()).json()["state"] == "submitted"


def test_repeating_the_same_result_is_harmless_and_a_different_one_is_refused(app, alice):
    sid = start(app, alice)
    first = send(app, sid, raw=6, details={"a": 1, "b": 2})
    again = send(app, sid, raw=6, details={"b": 2, "a": 1})  # same content, different key order
    assert again.status_code == 200 and again.json() == {**first.json(), "duplicate": True}
    changed = send(app, sid, raw=7)
    assert changed.status_code == 409
    assert send(app, sid, raw=6, details={"a": 2}).status_code == 409
    (row,) = rows(app)
    assert row.raw == 6


def test_a_bad_result_leaves_the_session_open(app, alice):
    sid = start(app, alice)
    assert send(app, sid, raw=99).status_code == 400  # outside 0-7
    assert send(app, sid, raw=-1).status_code == 400
    assert partner(app).post(f"{G}/sessions/{sid}/result", json={"raw": "six"}, headers=auth()).status_code == 422
    assert rows(app) == [] and partner(app).get(f"{G}/sessions/{sid}", headers=auth()).json()["state"] == "open"
    assert send(app, sid, raw=5).status_code == 200


def test_a_session_belongs_to_its_game_and_key(app, alice):
    sid = start(app, alice)
    assert partner(app).post(f"/api/v1/games/dummy-verified/sessions/{sid}/result", json={"raw": 1}, headers=auth()).status_code == 404
    assert send(app, "nope").status_code == 404
    assert send(app, sid, key="z" * 32).status_code == 401
    assert rows(app) == []


def test_an_unexchanged_session_cannot_take_a_result(app, alice):
    launch_code(alice)
    (row,) = sessions(app)
    assert send(app, row.id).status_code == 404


def test_an_expired_session_takes_nothing(app, alice):
    sid = start(app, alice)
    with app.state.Session() as s, s.begin():
        s.execute(update(PlaySession).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    assert send(app, sid).status_code == 410
    assert partner(app).get(f"{G}/sessions/{sid}", headers=auth()).json()["state"] == "expired"
    assert rows(app) == []


def test_two_sessions_on_one_day_keep_the_first_score(app, alice):
    one, two = start(app, alice), start(app, alice)
    assert send(app, one, raw=6).json()["points"] == 86
    r = send(app, two, raw=1)
    assert r.status_code == 200 and r.json()["duplicate"] is True and r.json()["points"] == 86
    assert len(rows(app)) == 1


def test_the_old_and_new_calls_agree_about_the_day(app, alice):
    assert report(partner(app), token_for(alice), raw=5).json()["duplicate"] is False
    sid = start(app, alice)
    r = send(app, sid, raw=1)
    assert r.json()["duplicate"] is True and r.json()["points"] == round(5 / 7 * 100) and len(rows(app)) == 1


def test_the_session_day_is_when_it_started(app, alice):
    sid = start(app, alice)
    yesterday = app_today() - timedelta(days=1)
    with app.state.Session() as s, s.begin():
        s.execute(update(PlaySession).values(day=yesterday))
    send(app, sid, raw=4)
    (row,) = rows(app)
    assert row.played_on == yesterday and row.play_key == yesterday.isoformat()


def test_guests_play_and_their_session_follows_them_into_an_account(app, client):
    client.post("/api/auth/guest")
    code = launch_code(client)
    assert client.post("/api/auth/dev", json={"name": "Gus"}).status_code == 200  # the guest becomes Gus, keeping everything
    r = partner(app).post(f"{G}/sessions", json={"code": code}, headers=auth())
    assert r.status_code == 200 and r.json()["player"]["name"] == "Gus"
    assert send(app, r.json()["sessionId"], raw=7).json()["points"] == 100
    with app.state.Session() as s:
        assert s.scalar(select(func.count()).select_from(Score)) == 1


def test_deleting_an_account_deletes_its_sessions(app, alice):
    start(app, alice)
    launch_code(alice)
    assert len(sessions(app)) == 2
    assert alice.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    assert sessions(app) == []


def test_old_unused_launches_are_swept(app, alice):
    launch_code(alice)
    with app.state.Session() as s, s.begin():
        s.execute(update(PlaySession).values(created_at=datetime.now(UTC) - timedelta(days=8)))
    launch_code(alice)
    assert len(sessions(app)) == 1


# --- keys, limits, other kinds of game -----------------------------------------------------------------------------


def test_either_key_works_while_a_key_is_being_rotated(tmp_path):
    from conftest import fake_google

    NEXT = "n" * 32
    app = create_app(make_settings(tmp_path, partner_keys={"westerndle": KEY}, partner_keys_next={"westerndle": NEXT}), google_verifier=fake_google)
    with TestClient(app) as p, login(app, "Rae") as rae:
        for key in (KEY, NEXT):
            assert p.get(G, headers=auth(key)).status_code == 200
        assert p.get(G, headers=auth("q" * 32)).status_code == 401
        code_a, code_b = launch_code(rae), launch_code(rae)
        assert p.post(f"{G}/sessions", json={"code": code_a}, headers=auth(NEXT)).status_code == 200
        assert report(p, token_for(rae), raw=3, key=NEXT).status_code == 200  # the older call honours it too
        assert p.post(f"{G}/sessions", json={"code": code_b}, headers=auth(KEY)).status_code == 200


def test_a_next_key_alone_is_not_enough_to_lock_out_a_game_with_no_key(tmp_path):
    from conftest import fake_google

    app = create_app(make_settings(tmp_path, partner_keys_next={"westerndle": "n" * 32}), google_verifier=fake_google)
    with TestClient(app) as p:
        assert p.get(G, headers=auth("n" * 32)).status_code == 200  # a key in rotation is a key
        assert p.get(G, headers=auth("")).status_code == 401


def test_keys_are_read_from_the_environment_with_next_kept_apart(monkeypatch):
    from app.config import _partner_keys

    monkeypatch.setenv("ARCADIA_PARTNER_KEY_MY_GAME", "a" * 30)
    monkeypatch.setenv("ARCADIA_PARTNER_KEY_MY_GAME_NEXT", "b" * 30)
    assert _partner_keys("")["my-game"] == "a" * 30 and "my-game-next" not in _partner_keys("")
    assert _partner_keys("_NEXT") == {"my-game": "b" * 30}


def test_short_next_keys_are_refused(tmp_path):
    from app.config import UnsafeDatabase

    with pytest.raises(UnsafeDatabase, match="too short"):
        make_settings(tmp_path, partner_keys_next={"westerndle": "short"})


def test_each_game_has_its_own_request_budget(tmp_path):
    from conftest import fake_google

    app = create_app(make_settings(tmp_path, partner_keys={"westerndle": KEY}, partner_requests_per_minute=3), google_verifier=fake_google)
    with TestClient(app) as p:
        codes = [p.get(G, headers=auth()).status_code for _ in range(5)]
        assert codes == [200, 200, 200, 429, 429]
        assert p.get(G, headers=auth()).headers["Retry-After"].isdigit()


@pytest.fixture()
def two_games(tmp_path):
    """The shipped games plus a second partner game with its own key."""
    from conftest import fake_google

    d = tmp_path / "games"
    shutil.copytree(ROOT / "games", d)
    shutil.copytree(d / "westerndle", d / "pinball")
    m = json.loads((d / "pinball" / "manifest.json").read_text())
    m.update(key="pinball", name="Pinball", url="https://pinball.example")
    for k in ("leaderboards", "achievements", "screenshots"):
        m.pop(k, None)
    (d / "pinball" / "manifest.json").write_text(json.dumps(m))
    other = "p" * 32
    app = create_app(make_settings(tmp_path, games_dir=d, partner_keys={"westerndle": KEY, "pinball": other}), google_verifier=fake_google)
    yield app, other


def test_keys_and_codes_do_not_cross_between_games(two_games):
    app, other = two_games
    with TestClient(app) as p, login(app, "Pia") as pia:
        code = launch_code(pia, "pinball")
        assert p.post("/api/v1/games/pinball/sessions", json={"code": code}, headers=auth(KEY)).status_code == 401  # westerndle's key
        assert p.post(f"{G}/sessions", json={"code": code}, headers=auth()).status_code == 404  # a pinball code, offered to westerndle
        assert p.get("/api/v1/games/pinball", headers=auth(other)).status_code == 200
        sid = p.post("/api/v1/games/pinball/sessions", json={"code": code}, headers=auth(other)).json()["sessionId"]
        assert p.post(f"{G}/sessions/{sid}/result", json={"raw": 3}, headers=auth()).status_code == 404  # another game's session
        assert p.post(f"/api/v1/games/pinball/sessions/{sid}/result", json={"raw": 3}, headers=auth(other)).json()["points"] == 43


# --- the partner client --------------------------------------------------------------------------------------------


def via(app):
    """A transport that sends the client's requests into the app instead of the network."""
    c = TestClient(app)

    def transport(method, url, headers, body, timeout):
        r = c.request(method, urlsplit(url).path, headers=headers, content=body)
        return r.status_code, dict(r.headers), r.content

    return transport


def test_the_client_runs_the_whole_flow(app, alice):
    a = ArcadiaPartner("https://arcadia.example/", "westerndle", KEY, transport=via(app))
    assert a.ping()["game"]["name"] == "Westerndle"
    url = alice.post("/api/games/westerndle/launch").json()["url"]
    sess = a.exchange(code_from_url(url))
    assert a.session(sess["sessionId"])["state"] == "open"
    assert a.submit(sess["sessionId"], 6, {"guesses": 6})["points"] == 86
    assert a.submit(sess["sessionId"], 6, {"guesses": 6})["duplicate"] is True
    with pytest.raises(ArcadiaError) as e:
        a.submit(sess["sessionId"], 2)
    assert e.value.status == 409 and "different result" in e.value.message
    with pytest.raises(ArcadiaError) as e:
        a.exchange(code_from_url(url))
    assert e.value.status == 409


def test_the_client_never_prints_its_key(app):
    a = ArcadiaPartner("https://arcadia.example", "westerndle", KEY)
    assert KEY not in repr(a) and KEY not in str(a)
    with pytest.raises(ValueError):
        ArcadiaPartner("https://arcadia.example", "westerndle", "")


def test_the_client_retries_busy_and_down_answers_but_not_mistakes():
    script = [(503, {}, b"{}"), (429, {"Retry-After": "7"}, b'{"detail": "slow"}'), OSError("reset"), (200, {}, b'{"ok": true}')]
    seen, naps = [], []

    def transport(method, url, headers, body, timeout):
        seen.append(headers["Authorization"])
        step = script.pop(0)
        if isinstance(step, Exception):
            raise step
        return step

    a = ArcadiaPartner("https://a.example", "g", "k" * 30, transport=transport, sleep=naps.append, backoff=1)
    assert a.ping() == {"ok": True}
    assert len(seen) == 4 and naps == [1, 7.0, 4]  # backoff, then the server's Retry-After, then backoff again

    calls = []

    def refuse(*args):
        calls.append(1)
        return 400, {}, b'{"detail": "score outside the game\'s declared range"}'

    b = ArcadiaPartner("https://a.example", "g", "k" * 30, transport=refuse, sleep=naps.append)
    with pytest.raises(ArcadiaError, match="declared range"):
        b.submit("s", 99)
    assert len(calls) == 1  # a 4xx is not retried


def test_the_client_gives_up_after_its_retries():
    def down(*args):
        raise OSError("no route")

    naps = []
    a = ArcadiaPartner("https://a.example", "g", "k" * 30, transport=down, sleep=naps.append, retries=2)
    with pytest.raises(ArcadiaError) as e:
        a.ping()
    assert e.value.status == 0 and "could not reach" in e.value.message and len(naps) == 2
