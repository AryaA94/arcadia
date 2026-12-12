"""Serving the built frontend, including the files that make it installable."""

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from conftest import fake_google, make_settings


@pytest.fixture()
def web(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>app</html>")
    (dist / "sw.js").write_text("// sw")
    (dist / "offline.html").write_text("offline")
    (dist / "manifest.webmanifest").write_text('{"name":"x"}')
    (dist / "assets" / "app-abc123.js").write_text("// js")
    settings = make_settings(tmp_path)
    settings.static_dir = dist
    with TestClient(create_app(settings, google_verifier=fake_google)) as c:
        yield c


def test_manifest_has_its_own_content_type_and_is_never_cached_stale(web):
    r = web.get("/manifest.webmanifest")
    assert r.headers["content-type"].startswith("application/manifest+json")
    assert r.headers["cache-control"] == "no-cache"


def test_service_worker_is_always_revalidated(web):
    r = web.get("/sw.js")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"


def test_unknown_pages_get_the_app_but_unknown_api_paths_get_404(web):
    assert web.get("/league").text == "<html>app</html>"
    assert web.get("/play/westerndle").text == "<html>app</html>"
    assert web.get("/api/nope").status_code == 404


def test_the_real_frontend_ships_the_install_files():
    from pathlib import Path
    import json
    pub = Path(__file__).resolve().parents[2] / "frontend" / "public"
    m = json.loads((pub / "manifest.webmanifest").read_text())
    assert m["display"] == "standalone" and m["start_url"] == "/"
    for icon in m["icons"]:
        assert (pub / icon["src"].lstrip("/")).is_file()
    assert {i["sizes"] for i in m["icons"]} >= {"192x192", "512x512"}
    assert (pub / "sw.js").is_file() and (pub / "offline.html").is_file() and (pub / "apple-touch-icon.png").is_file()
