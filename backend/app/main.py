"""Arcadia API (FastAPI)."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import auth, games, leagues, partners, profile
from .config import Settings
from .deps import RateLimiter
from .db import init_db, make_engine, session_factory
from .registry import load_registry

log = logging.getLogger("arcadia")


def create_app(settings: Settings | None = None, google_verifier=None) -> FastAPI:
    settings = settings or Settings()
    engine = make_engine(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Development keeps its database current with the same migrations production runs, so a schema change
        # never leaves a developer's database behind. Production runs them before start (python -m app.migrate).
        # Tests build tables directly, which is faster.
        if settings.env == "dev":
            from .migrate import upgrade

            upgrade(settings.database_url)
        elif settings.env == "test":
            init_db(engine)
        log.info("games: %s", ", ".join(app.state.registry.games) or "none")
        yield
        engine.dispose()

    app = FastAPI(title="Arcadia API", lifespan=lifespan)
    app.state.settings = settings
    app.state.Session = session_factory(engine)
    app.state.engine = engine
    app.state.guest_limiter = RateLimiter(settings.guest_limit_per_hour)
    app.state.registry = load_registry(settings.games_dir, strict=settings.strict_registry)
    app.state.verify_google = google_verifier or (lambda token: auth.verify_google_token(token, settings.google_client_id))

    @app.get("/api/health")
    def health():
        return {"ok": True, "env": settings.env, "games": sorted(app.state.registry.games), "gameErrors": app.state.registry.errors if settings.env != "prod" else {}}

    for r in (auth.router, games.router, partners.router, leagues.router, profile.router):
        app.include_router(r)

    static = settings.static_dir
    if static.is_dir() and (static / "index.html").is_file():
        if (static / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=static / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path == "api" or path.startswith("api/"):
                raise HTTPException(404, "no such API endpoint")
            f = (static / path).resolve()
            if path and f.is_file() and static.resolve() in f.parents:
                headers = {"Cache-Control": "no-cache"} if path in ("sw.js", "manifest.webmanifest", "offline.html") else None
                media = "application/manifest+json" if f.suffix == ".webmanifest" else None
                return FileResponse(f, headers=headers, media_type=media)
            return FileResponse(static / "index.html", headers={"Cache-Control": "no-cache"})

    return app


def get_app() -> FastAPI:
    return create_app()
