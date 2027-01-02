"""The store: search, filters, sorting, a game's page, favourites, the library and the admin's game switches."""

import json
import shutil

import pytest
from conftest import ROOT, login, make_settings
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_leagues import add_score

from app.db import AuditLog, Launch, Score
from app.main import create_app
from app.registry import RegistryError, load_registry

KEYS = {"westerndle", "noise-floor", "dummy-arcade", "dummy-verified", "clean-cut", "flux-bird", "breakline"}


@pytest.fixture()
def boss(app, client):
    c = login(app, "Boss")
    yield c
    c.__exit__(None, None, None)


def keys(resp):
    return [g["key"] for g in resp.json()["items"]]


# --- browse and search ----------------------------------------------------------------------------------------------


def test_the_catalog_lists_every_game_with_store_fields(client):
    body = client.get("/api/catalog").json()
    assert {g["key"] for g in body["items"]} == KEYS and body["total"] == 7
    westerndle = next(g for g in body["items"] if g["key"] == "westerndle")
    assert westerndle["genres"] == ["puzzle", "trivia"] and westerndle["cover"].endswith("cover.webp")
    assert westerndle["releaseDate"] == "2026-11-17" and westerndle["isFavorite"] is False
    assert "description" not in westerndle  # the long text belongs to the detail page
    assert "folder" not in json.dumps(body) and "module" not in json.dumps(body)


def test_search_matches_names_tags_and_descriptions_and_ranks_titles_first(client):
    assert keys(client.get("/api/catalog", params={"q": "westerndle"})) == ["westerndle"]
    assert keys(client.get("/api/catalog", params={"q": "ocean"}))[0] == "noise-floor"  # a tag; a near miss ("clean") may follow
    assert "dummy-verified" in keys(client.get("/api/catalog", params={"q": "secret number"}))  # words in the description
    assert keys(client.get("/api/catalog", params={"q": "NOISE"})) == ["noise-floor"]  # case doesn't matter
    both = keys(client.get("/api/catalog", params={"q": "test game"}))
    assert set(both) == {"dummy-arcade", "dummy-verified"}
    first = keys(client.get("/api/catalog", params={"q": "sig"}))[0]
    assert first == "dummy-arcade"  # "Signal Lock" starts with it


def test_a_search_with_no_matches_is_an_empty_list_not_an_error(client):
    r = client.get("/api/catalog", params={"q": "zzzz-nothing"})
    assert r.status_code == 200 and r.json()["items"] == [] and r.json()["total"] == 0 and r.json()["pages"] == 1
    assert client.get("/api/catalog", params={"q": "westerndle ocean"}).json()["items"] == []  # every word must match


def test_search_forgives_a_slipped_letter_but_not_a_different_word(client):
    names = lambda q: [g["key"] for g in client.get("/api/catalog", params={"q": q}).json()["items"]]  # noqa: E731
    assert "westerndle" in names("westrndle") and "westerndle" in names("wetserndle")
    assert "noise-floor" in names("noize floor")
    assert names("qzxv") == [] and names("cat") == []  # short words must match exactly


def test_search_text_is_treated_as_text(client):
    for q in ["' OR 1=1 --", "%", "_", "<script>alert(1)</script>", "x" * 80]:
        assert client.get("/api/catalog", params={"q": q}).status_code == 200
    assert client.get("/api/catalog", params={"q": "x" * 81}).status_code == 422


def test_filters_combine(client):
    assert set(keys(client.get("/api/catalog", params={"genre": "puzzle"}))) == {"westerndle", "noise-floor", "dummy-verified"}
    assert keys(client.get("/api/catalog", params={"genre": "puzzle", "feature": "sound"})) == ["noise-floor"]
    assert set(keys(client.get("/api/catalog", params={"cadence": "anytime"}))) == {"dummy-arcade", "clean-cut", "flux-bird", "breakline"}
    assert set(keys(client.get("/api/catalog", params={"type": "external"}))) == {"westerndle"}
    assert set(keys(client.get("/api/catalog", params={"verified": "false"}))) == {"noise-floor", "dummy-arcade", "clean-cut", "flux-bird", "breakline"}
    assert client.get("/api/catalog", params={"genre": "no-such-genre"}).json()["items"] == []
    assert client.get("/api/catalog", params={"type": "magic"}).status_code == 422


def test_facets_count_what_exists(client):
    f = client.get("/api/catalog").json()["facets"]
    assert {g["id"]: g["count"] for g in f["genres"]}["puzzle"] == 3
    assert {g["id"]: g["label"] for g in f["genres"]}["puzzle"] == "Puzzle"
    assert f["cadence"] == {"anytime": 4, "daily": 3}
    assert {x["id"] for x in f["features"]} <= {"single-player", "multiplayer", "daily-challenge", "touch-friendly", "keyboard", "sound"}


def test_sorting(client):
    names = [g["name"] for g in client.get("/api/catalog", params={"sort": "name"}).json()["items"]]
    assert names == sorted(names, key=str.lower)
    newest = keys(client.get("/api/catalog", params={"sort": "newest"}))
    assert newest[-1] == "noise-floor" and newest[-2] == "westerndle"  # 2026-10-24 is the oldest, then 2026-11-17
    featured = client.get("/api/catalog", params={"sort": "featured"}).json()["items"]
    assert {g["key"] for g in featured[:2]} == {"westerndle", "noise-floor"}  # the manifests' featured games come first
    assert client.get("/api/catalog", params={"sort": "luck"}).status_code == 422


def test_popular_and_trending_follow_real_plays(app, client, alice, bob):
    for who, game, n in [("Alice", "dummy-verified", 2), ("Bob", "dummy-verified", 1), ("Alice", "westerndle", 1)]:
        for i in range(n):
            add_score(app, who, game, 50, True, play_key=f"{who}-{game}-{i}")
    for sort in ("popular", "trending"):
        assert keys(client.get("/api/catalog", params={"sort": sort}))[:2] == ["dummy-verified", "westerndle"]
    stats = {g["key"]: g["stats"] for g in client.get("/api/catalog").json()["items"]}
    assert stats["dummy-verified"] == {"plays": 3, "players": 2} and stats["noise-floor"] == {"plays": 0, "players": 0}


def test_invalidated_scores_do_not_count(app, client, alice):
    add_score(app, "Alice", "dummy-verified", 50, True)
    from datetime import UTC, datetime
    with app.state.Session() as s, s.begin():
        s.scalar(select(Score)).invalidated_at = datetime.now(UTC)
    stats = {g["key"]: g["stats"] for g in client.get("/api/catalog").json()["items"]}
    assert stats["dummy-verified"] == {"plays": 0, "players": 0}


def test_pagination(client):
    first = client.get("/api/catalog", params={"limit": 3, "sort": "name"}).json()
    second = client.get("/api/catalog", params={"limit": 3, "page": 2, "sort": "name"}).json()
    assert len(first["items"]) == 3 and len(second["items"]) == 3 and first["pages"] == 3 == second["pages"]
    assert not {g["key"] for g in first["items"]} & {g["key"] for g in second["items"]}
    assert client.get("/api/catalog", params={"page": 99}).json()["items"] == []
    assert client.get("/api/catalog", params={"limit": 51}).status_code == 422
    assert client.get("/api/catalog", params={"page": 0}).status_code == 422


def test_the_stats_cache_holds_numbers_for_a_moment(tmp_path):
    app = create_app(make_settings(tmp_path, catalog_cache_seconds=60), google_verifier=__import__("conftest").fake_google)
    with TestClient(app) as c:
        c.post("/api/auth/dev", json={"name": "Alice"})
        before = c.get("/api/catalog").json()["items"]
        add_score(app, "Alice", "dummy-verified", 50, True)
        after = c.get("/api/catalog").json()["items"]
        assert {g["key"]: g["stats"] for g in after} == {g["key"]: g["stats"] for g in before}


# --- the store's front page -----------------------------------------------------------------------------------------


def test_store_sections_only_show_what_is_true(client):
    body = client.get("/api/store").json()
    assert {g["key"] for g in body["featured"]} == {"westerndle", "noise-floor"}
    assert [g["key"] for g in body["recentlyAdded"][:3]] == ["breakline", "flux-bird", "clean-cut"]  # added 2027-01-02, 2026-12-29 and 2026-12-27
    assert {g["key"] for g in body["recentlyAdded"][3:5]} == {"dummy-arcade", "dummy-verified"}  # both added 2026-12-12; then Westerndle, then Noise Floor
    assert body["popular"] == [] and body["trending"] == []  # nobody has finished a game yet
    assert body["recentlyPlayed"] == [] and body["recommended"] == []
    ids = {c["id"] for c in body["collections"]}
    assert ids == {"daily", "verified", "play-anytime"}
    daily = next(c for c in body["collections"] if c["id"] == "daily")
    assert {g["key"] for g in daily["games"]} == {"westerndle", "noise-floor", "dummy-verified"}


def test_store_popular_trending_and_recently_played_appear_after_play(app, alice):
    add_score(app, "Alice", "dummy-verified", 80, True)
    body = alice.get("/api/store").json()
    assert [g["key"] for g in body["popular"]] == ["dummy-verified"] == [g["key"] for g in body["trending"]]
    assert [g["key"] for g in body["recentlyPlayed"]] == ["dummy-verified"]


def test_recommendations_share_genres_with_games_you_played_and_skip_played_ones(app, alice):
    add_score(app, "Alice", "dummy-verified", 80, True)  # puzzle + casual
    rec = [g["key"] for g in alice.get("/api/store").json()["recommended"]]
    assert "dummy-verified" not in rec and set(rec) == {"westerndle", "noise-floor"}  # puzzle games; Signal Lock shares nothing
    assert "dummy-arcade" not in rec


def test_an_admin_can_pin_and_unpin_the_carousel(boss, client):
    assert boss.patch("/api/admin/games/dummy-arcade", json={"featured": True}).status_code == 200
    assert {g["key"] for g in client.get("/api/store").json()["featured"]} == {"westerndle", "noise-floor", "dummy-arcade"}
    boss.patch("/api/admin/games/westerndle", json={"featured": False})
    assert "westerndle" not in {g["key"] for g in client.get("/api/store").json()["featured"]}
    boss.patch("/api/admin/games/westerndle", json={"clearFeatured": True})
    assert "westerndle" in {g["key"] for g in client.get("/api/store").json()["featured"]}


# --- a game's page --------------------------------------------------------------------------------------------------


def test_game_detail(app, client, alice):
    d = client.get("/api/games/westerndle/detail").json()
    assert d["name"] == "Westerndle" and d["description"].startswith("A daily Wordle-style") and d["developer"]["name"] == "AryaA94"
    assert [g["label"] for g in d["genres"]] == ["Puzzle", "Trivia"] and d["external"] is True and d["personal"] is None
    assert d["banner"].endswith("banner.webp") and d["screenshots"] == ["/api/game-files/westerndle/screenshot-1.jpg", "/api/game-files/westerndle/screenshot-2.jpg"]
    assert {g["key"] for g in d["similar"]} <= KEYS - {"westerndle"} and d["similar"]
    assert "items" not in d and "players" not in d  # other players come from the leaderboard endpoint, not the game page
    mine = alice.get("/api/games/dummy-verified/detail").json()
    assert mine["personal"] == {"plays": 0, "best": None, "lastPlayedAt": None}
    add_score(app, "Alice", "dummy-verified", 70, True)
    assert alice.get("/api/games/dummy-verified/detail").json()["personal"]["best"] == 70


def test_the_screenshots_in_the_repository_are_served(client):
    for key, name in [("westerndle", "screenshot-1.jpg"), ("westerndle", "screenshot-2.jpg"), ("dummy-verified", "screenshot-1.png"), ("dummy-arcade", "screenshot-1.png"), ("clean-cut", "screenshot-1.webp"), ("clean-cut", "screenshot-2.webp"), ("flux-bird", "screenshot-1.png"), ("flux-bird", "screenshot-2.png"), ("breakline", "screenshot-1.webp")]:
        r = client.get(f"/api/game-files/{key}/{name}")
        assert r.status_code == 200 and len(r.content) > 1000


def test_detail_of_an_unknown_game_is_404(client):
    assert client.get("/api/games/nope/detail").status_code == 404


def test_detail_never_exposes_server_paths_or_keys(client):
    text = json.dumps(client.get("/api/games/dummy-verified/detail").json())
    assert "server.py" not in text and "/home/" not in text and "folder" not in text


def test_banners_are_served_for_every_game_type_but_code_is_not(client):
    for key in KEYS:
        banner = client.get(f"/api/games/{key}/detail").json()["banner"]
        assert client.get(banner).status_code == 200
    assert client.get("/api/game-files/dummy-verified/server.py").status_code == 404
    assert client.get("/api/game-files/dummy-verified/manifest.json").status_code == 404
    assert client.get("/api/game-files/dummy-verified/banner.svg").headers["content-security-policy"].startswith("default-src 'none'")


# --- favourites -----------------------------------------------------------------------------------------------------


def test_favorites_toggle_and_are_private(app, alice, bob):
    assert alice.put("/api/favorites/westerndle").json() == {"key": "westerndle", "isFavorite": True}
    assert alice.put("/api/favorites/westerndle").status_code == 200  # tapping twice is fine
    assert keys(alice.get("/api/catalog", params={"favorites": "true"})) == ["westerndle"]
    assert alice.get("/api/games/westerndle/detail").json()["isFavorite"] is True
    assert bob.get("/api/games/westerndle/detail").json()["isFavorite"] is False  # Bob can't see Alice's
    assert keys(bob.get("/api/catalog", params={"favorites": "true"})) == []
    assert [g["key"] for g in alice.get("/api/library").json()["favorites"]] == ["westerndle"]
    assert alice.delete("/api/favorites/westerndle").json()["isFavorite"] is False
    assert alice.delete("/api/favorites/westerndle").status_code == 200
    assert alice.get("/api/library").json()["favorites"] == []


def test_favorites_need_a_real_game_and_a_session(app, client, alice):
    assert alice.put("/api/favorites/nope").status_code == 404
    assert client.put("/api/favorites/westerndle").status_code == 401


def test_guests_can_favorite_too(app):
    with TestClient(app) as g:
        assert g.post("/api/auth/guest").status_code == 200
        assert g.put("/api/favorites/noise-floor").status_code == 200
        assert [x["key"] for x in g.get("/api/library").json()["favorites"]] == ["noise-floor"]


# --- the library ----------------------------------------------------------------------------------------------------


def test_library_needs_a_session(client):
    assert client.get("/api/library").status_code == 401


def test_library_orders_recently_played_and_counts_partner_launches(app, alice):
    assert alice.get("/api/library").json()["recentlyPlayed"] == []
    alice.post("/api/games/westerndle/launch")  # opened, no score yet
    add_score(app, "Alice", "dummy-verified", 60, True)
    lib = alice.get("/api/library").json()
    assert [g["key"] for g in lib["recentlyPlayed"]] == ["dummy-verified", "westerndle"]
    assert lib["recentlyPlayed"][0]["personal"]["best"] == 60 and lib["recentlyPlayed"][1]["personal"]["plays"] == 0
    with app.state.Session() as s:
        assert len(list(s.scalars(select(Launch)))) == 1


def test_library_continue_playing_lists_unfinished_daily_games(alice):
    assert alice.get("/api/library").json()["continuePlaying"] == []
    alice.get("/api/games/dummy-verified/play")  # starts today's game
    assert [g["key"] for g in alice.get("/api/library").json()["continuePlaying"]] == ["dummy-verified"]
    for n in range(1, 101):
        r = alice.post("/api/games/dummy-verified/act", json={"action": {"value": n}})
        if r.json()["done"]:
            break
    assert alice.get("/api/library").json()["continuePlaying"] == []
    assert len(alice.get("/api/library").json()["history"]["items"]) == 1


def test_library_history_is_paginated_and_private(app, alice, bob):
    for i in range(5):
        add_score(app, "Alice", "dummy-arcade", 10 + i, False, play_key=f"run-{i}")
    add_score(app, "Bob", "dummy-arcade", 99, False, play_key="bob-run")
    h = alice.get("/api/library", params={"limit": 2, "page": 2}).json()["history"]
    assert h["total"] == 5 and h["pages"] == 3 and len(h["items"]) == 2
    assert all(i["points"] != 99 for i in h["items"]) and h["items"][0]["name"] == "Signal Lock"


# --- hiding games ---------------------------------------------------------------------------------------------------


def test_a_disabled_game_disappears_for_players_and_comes_back(app, boss, alice):
    r = boss.patch("/api/admin/games/dummy-verified", json={"enabled": False})
    assert r.status_code == 200 and r.json()["enabled"] is False
    assert "dummy-verified" not in {g["key"] for g in alice.get("/api/games").json()["games"]}
    assert "dummy-verified" not in keys(alice.get("/api/catalog"))
    assert alice.get("/api/games/dummy-verified/detail").status_code == 404
    assert alice.get("/api/games/dummy-verified/play").status_code == 404
    assert alice.post("/api/games/dummy-verified/act", json={"action": {"value": 1}}).status_code == 404
    assert alice.get("/api/game-files/dummy-verified/cover.svg").status_code == 404
    assert "dummy-verified" not in {g["key"] for g in alice.get("/api/store").json()["recentlyAdded"]}
    listed = {g["key"]: g for g in boss.get("/api/admin/games").json()["items"]}
    assert listed["dummy-verified"]["enabled"] is False  # the admin still sees it, to switch it back on
    boss.patch("/api/admin/games/dummy-verified", json={"enabled": True})
    assert alice.get("/api/games/dummy-verified/detail").status_code == 200
    with app.state.Session() as s:
        actions = [a.action for a in s.scalars(select(AuditLog))]
    assert actions.count("game.update") == 2


def test_the_hidden_game_keeps_its_scores(app, boss, alice):
    add_score(app, "Alice", "dummy-verified", 55, True)
    boss.patch("/api/admin/games/dummy-verified", json={"enabled": False})
    boss.patch("/api/admin/games/dummy-verified", json={"enabled": True})
    assert alice.get("/api/games/dummy-verified/detail").json()["personal"]["best"] == 55


def test_only_admins_touch_game_switches(client, alice, bob):
    for c in (client, alice, bob):
        assert c.get("/api/admin/games").status_code in (401, 403)
        assert c.patch("/api/admin/games/westerndle", json={"enabled": False}).status_code in (401, 403)
    assert "westerndle" in keys(client.get("/api/catalog"))


def test_game_patch_validates(boss):
    assert boss.patch("/api/admin/games/nope", json={"enabled": False}).status_code == 404
    assert boss.patch("/api/admin/games/westerndle", json={}).status_code == 422


def test_admin_games_shows_real_counts(app, boss, alice):
    add_score(app, "Alice", "dummy-arcade", 12, False)
    alice.post("/api/games/westerndle/launch")
    alice.put("/api/favorites/westerndle")
    rows = {g["key"]: g for g in boss.get("/api/admin/games").json()["items"]}
    assert rows["dummy-arcade"]["plays"] == 1 and rows["dummy-arcade"]["players"] == 1
    assert rows["westerndle"]["launches30"] == 1 and rows["westerndle"]["favorites"] == 1 and rows["westerndle"]["plays"] == 0


# --- manifests ------------------------------------------------------------------------------------------------------


def game_dir(tmp_path, **patch):
    d = tmp_path / "games"
    shutil.copytree(ROOT / "games", d)
    g = d / "dummy-arcade"
    m = json.loads((g / "manifest.json").read_text())
    m.update(patch)
    (g / "manifest.json").write_text(json.dumps(m))
    return d


@pytest.mark.parametrize("patch,message", [
    ({"genres": ["nonsense"]}, "genres must be"),
    ({"genres": ["puzzle", "arcade", "action", "casual"]}, "genres must be"),
    ({"tags": ["Has Spaces"]}, "tags must be"),
    ({"tags": [f"t{i}" for i in range(9)]}, "tags must be"),
    ({"features": ["teleporting"]}, "features must be"),
    ({"releaseDate": "12/12/2026"}, "releaseDate must be"),
    ({"developer": {"name": "x", "url": "http://insecure.example"}}, "developer url"),
    ({"developer": {"name": "x", "email": "a@b.c"}}, "developer must"),
    ({"banner": "missing.svg"}, "banner"),
    ({"banner": "../x.svg"}, "banner"),
    ({"screenshots": ["nope.png"]}, "screenshot"),
    ({"description": "x" * 3001}, "description"),
    ({"featured": "yes"}, "featured must be"),
    ({"version": ""}, "version"),
    ({"theme": {"accent": "red", "motion": "radar"}}, "theme must"),
    ({"theme": {"accent": "#ff0000", "motion": "confetti"}}, "theme must"),
    ({"theme": {"accent": "#ff0000"}}, "theme must"),
    ({"theme": {"accent": "#ff0000", "motion": "radar", "css": "x"}}, "theme must"),
    ({"theme": "radar"}, "theme must"),
])
def test_store_fields_are_checked(tmp_path, patch, message):
    with pytest.raises(RegistryError, match=message):
        load_registry(game_dir(tmp_path, **patch), strict=True)


def test_screenshots_load_and_are_served_but_not_for_sandboxed_code(tmp_path):
    d = game_dir(tmp_path, screenshots=["shot-1.png"])
    (d / "dummy-arcade" / "shot-1.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    reg = load_registry(d, strict=True)
    assert reg.games["dummy-arcade"].screenshots == ("shot-1.png",)
    with TestClient(create_app(make_settings(tmp_path, games_dir=d))) as c:
        assert c.get("/api/games/dummy-arcade/detail").json()["screenshots"] == ["/api/game-files/dummy-arcade/shot-1.png"]
        assert c.get("/api/game-files/dummy-arcade/shot-1.png").status_code == 200


def test_unlisted_files_of_a_verified_game_stay_private(tmp_path):
    d = game_dir(tmp_path)
    (d / "dummy-verified" / "notes.png").write_bytes(b"x")
    with TestClient(create_app(make_settings(tmp_path, games_dir=d))) as c:
        assert c.get("/api/game-files/dummy-verified/notes.png").status_code == 404  # only declared images are served


def test_a_bad_collection_file_is_an_error_and_unknown_games_in_it_are_skipped(tmp_path):
    d = game_dir(tmp_path)
    (d / "collections.json").write_text(json.dumps([{"id": "mine", "name": "Mine", "games": ["westerndle", "ghost"]}]))
    with TestClient(create_app(make_settings(tmp_path, games_dir=d))) as c:
        cols = c.get("/api/store").json()["collections"]
        assert [(x["id"], [g["key"] for g in x["games"]]) for x in cols] == [("mine", ["westerndle"])]
    (d / "collections.json").write_text("{not json")
    with pytest.raises(RegistryError, match="not valid JSON"):
        load_registry(d, strict=True)


def test_each_games_theme_reaches_the_lists_and_the_store(client):
    games = {g["key"]: g for g in client.get("/api/games").json()["games"]}
    assert games["westerndle"]["theme"] == {"accent": "#d9a441", "motion": "tiles"}
    assert games["dummy-arcade"]["theme"]["motion"] == "radar"
    cards = {g["key"]: g for g in client.get("/api/catalog").json()["items"]}
    assert cards["noise-floor"]["theme"] == {"accent": "#69e2ff", "motion": "sonar"}
    assert client.get("/api/games/dummy-verified/detail").json()["theme"]["motion"] == "digits"
