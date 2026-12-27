import json
import shutil

import pytest
from conftest import ROOT, make_settings
from fastapi.testclient import TestClient

from app.main import create_app
from app.registry import RegistryError, load_registry


def games_copy(tmp_path):
    d = tmp_path / "games"
    shutil.copytree(ROOT / "games", d)
    return d


def test_repo_games_all_load():
    reg = load_registry(ROOT / "games", strict=True)
    assert {"westerndle", "dummy-verified", "dummy-arcade", "noise-floor"} <= set(reg.games)
    assert reg.games["westerndle"].verified and reg.games["westerndle"].external and not reg.games["dummy-arcade"].verified


def test_adding_a_folder_adds_a_game_with_no_hub_edits(tmp_path):
    d = games_copy(tmp_path)
    new = d / "my-new-game"
    new.mkdir()
    (new / "index.html").write_text("<html></html>")
    (new / "cover.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    (new / "manifest.json").write_text(json.dumps({
        "key": "my-new-game", "name": "My New Game", "type": "sandboxed", "cadence": "daily", "cover": "cover.svg",
        "score": {"mode": "linear", "min": 0, "max": 10},
    }))
    with TestClient(create_app(make_settings(tmp_path, games_dir=d))) as c:
        listed = {g["key"]: g for g in c.get("/api/games").json()["games"]}
        assert listed["my-new-game"]["cadence"] == "daily" and listed["my-new-game"]["verified"] is False
        assert c.get("/api/game-files/my-new-game/cover.svg").status_code == 200


@pytest.mark.parametrize("patch,message", [
    ({"key": "other"}, "key must match"),
    ({"type": "magic"}, "type must be"),
    ({"cadence": "hourly"}, "cadence must be"),
    ({"cover": "../x.svg"}, "cover"),
    ({"score": {"mode": "linear", "min": 1, "max": 1}}, "min < max"),
    ({"type": "verified", "cadence": "anytime"}, "daily for now"),
])
def test_bad_manifests_are_rejected(tmp_path, patch, message):
    d = tmp_path / "games"
    g = d / "bad-game"
    g.mkdir(parents=True)
    (g / "index.html").write_text("x")
    (g / "cover.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    m = {"key": "bad-game", "name": "Bad", "type": "sandboxed", "cadence": "anytime", "cover": "cover.svg", "score": {"mode": "linear", "min": 0, "max": 5}}
    (g / "manifest.json").write_text(json.dumps({**m, **patch}))
    with pytest.raises(RegistryError, match=message):
        load_registry(d, strict=True)


def test_a_broken_game_is_skipped_not_fatal(tmp_path):
    d = games_copy(tmp_path)
    (d / "dummy-arcade" / "manifest.json").write_text("{nope")
    reg = load_registry(d)
    assert "dummy-arcade" in reg.errors and "westerndle" in reg.games


def test_verified_game_missing_functions_is_rejected(tmp_path):
    d = games_copy(tmp_path)
    (d / "dummy-verified" / "server.py").write_text("def view(s): return {}\n")
    assert "missing" in load_registry(d).errors["dummy-verified"]


def test_server_code_is_never_served(client):
    assert client.get("/api/game-files/dummy-verified/server.py").status_code == 404
    assert client.get("/api/game-files/westerndle/manifest.json").status_code == 404  # verified and external games serve only their cover
    assert client.get("/api/game-files/westerndle/cover.webp").status_code == 200
    assert client.get("/api/game-files/dummy-arcade/../dummy-verified/server.py").status_code == 404
    assert client.get("/api/game-files/dummy-arcade/%2e%2e/dummy-verified/server.py").status_code == 404


def test_sandboxed_files_carry_a_sandbox_csp(client):
    r = client.get("/api/game-files/dummy-arcade/index.html")
    assert r.status_code == 200 and "sandbox allow-scripts" in r.headers["content-security-policy"]
    assert "connect-src 'none'" in r.headers["content-security-policy"]
    assert client.get("/api/game-files/_sdk/arcadia-sdk.js").status_code == 200


def test_a_sandboxed_game_may_load_its_own_modules_and_fonts(client):
    # The sandbox gives the page an opaque origin, so browsers refuse ES modules and fonts without this header.
    r = client.get("/api/game-files/clean-cut/src/main.js", headers={"Origin": "null"})
    assert r.status_code == 200 and "javascript" in r.headers["content-type"] and r.headers["access-control-allow-origin"] == "*"
    assert "access-control-allow-credentials" not in r.headers
    for path in ("/api/game-files/westerndle/cover.webp", "/api/games", "/api/me"):  # only the public files of browser games
        assert "access-control-allow-origin" not in client.get(path, headers={"Origin": "null"}).headers


def test_capabilities_widen_only_that_games_csp(client):
    plain = client.get("/api/game-files/dummy-arcade/index.html").headers["content-security-policy"]
    nf = client.get("/api/game-files/noise-floor/index.html").headers["content-security-policy"]
    assert "unsafe-eval" not in plain and "wasm-unsafe-eval" not in plain and "fonts.googleapis.com" not in plain
    assert "'wasm-unsafe-eval'" in nf and "'unsafe-eval'" in nf and "connect-src 'none'" in nf and "https://fonts.googleapis.com" in nf and "https://fonts.gstatic.com" in nf
    for csp in (plain, nf):  # whatever a game may do, it still can't talk to the network
        assert "connect-src 'none'" in csp and csp.startswith("sandbox allow-scripts")


@pytest.mark.parametrize("caps", [["network"], "wasm", [1]])
def test_unknown_capabilities_are_refused(tmp_path, caps):
    d = games_copy(tmp_path)
    m = json.loads((d / "dummy-arcade" / "manifest.json").read_text())
    m["capabilities"] = caps
    (d / "dummy-arcade" / "manifest.json").write_text(json.dumps(m))
    assert "capabilities" in load_registry(d).errors["dummy-arcade"]


def test_verified_games_take_no_capabilities(tmp_path):
    d = games_copy(tmp_path)
    m = json.loads((d / "dummy-verified" / "manifest.json").read_text())
    m["capabilities"] = ["wasm"]
    (d / "dummy-verified" / "manifest.json").write_text(json.dumps(m))
    assert "sandboxed" in load_registry(d).errors["dummy-verified"]


def test_external_games_need_an_https_url(tmp_path):
    d = games_copy(tmp_path)
    m = json.loads((d / "westerndle" / "manifest.json").read_text())
    for bad in ({"url": None}, {"url": "http://example.com"}, {"url": "javascript:alert(1)"}):
        (d / "westerndle" / "manifest.json").write_text(json.dumps({**m, **bad}))
        with pytest.raises(RegistryError, match="url"):
            load_registry(d, strict=True)
    (d / "westerndle" / "manifest.json").write_text(json.dumps({**m, "capabilities": ["wasm"]}))
    with pytest.raises(RegistryError, match="capabilities"):
        load_registry(d, strict=True)
    (d / "dummy-arcade" / "manifest.json").write_text(json.dumps({**json.loads((d / "dummy-arcade" / "manifest.json").read_text()), "url": "https://x.example"}))
    with pytest.raises(RegistryError, match="url"):
        load_registry(d, strict=True)


def test_external_game_is_listed_without_an_entry_page(client):
    g = {g["key"]: g for g in client.get("/api/games").json()["games"]}["westerndle"]
    assert g["type"] == "external" and g["verified"] is True and g["entry"] is None
