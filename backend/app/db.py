"""SQLAlchemy models. PostgreSQL for development and production; SQLite for fast tests."""

from __future__ import annotations

import secrets
from datetime import date, datetime, timezone

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, UniqueConstraint, create_engine
from sqlalchemy.sql import expression
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


class Base(DeclarativeBase):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


FRIEND_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O/1/I/L


def new_code(n: int = 6) -> str:
    return "".join(secrets.choice(FRIEND_ALPHABET) for _ in range(n))


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # Google's stable account id. This, not the email or the row id, is how a person is matched
    # when Westerndle's users are moved across. Dev logins use "dev:<name>".
    google_sub: Mapped[str] = mapped_column(String(64), unique=True)
    email: Mapped[str] = mapped_column(String(255))
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    picture: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Someone playing without an account. They get a real row so their scores and game state work the same way,
    # and it becomes (or merges into) a normal account when they sign in. Guests can't join leagues or add friends.
    is_guest: Mapped[bool] = mapped_column(Boolean, default=False, server_default=expression.false())
    friend_code: Mapped[str] = mapped_column(String(8), unique=True, default=new_code)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_login_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class LoginSession(Base):
    """A login. Only a hash of the cookie's random token is stored, so a database leak can't be replayed."""

    __tablename__ = "login_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GameSession(Base):
    """One player's server-held game for a verified game on one day. The state (answer included) never leaves the server."""

    __tablename__ = "game_sessions"
    __table_args__ = (UniqueConstraint("user_id", "game_key", "day", name="uq_one_game_per_user_key_day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    game_key: Mapped[str] = mapped_column(String(64))
    day: Mapped[date] = mapped_column(Date)
    state: Mapped[dict] = mapped_column(JSON)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ArcadeRun(Base):
    """A single play of a sandboxed game. It accepts one score, once, and only from the signed-in player who started it."""

    __tablename__ = "arcade_runs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: secrets.token_urlsafe(18))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    game_key: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    used: Mapped[bool] = mapped_column(Boolean, default=False)


class Score(Base):
    """A finished play of any game: the game's own raw number and the 0-100 points leagues use.

    verified is true only for scores a server-run game produced. Leagues read verified rows only.
    Browser stats imported from Westerndle live in imported_stats and never in this table.
    """

    __tablename__ = "scores"
    __table_args__ = (
        UniqueConstraint("user_id", "game_key", "play_key", name="uq_one_score_per_play"),
        Index("ix_scores_verified_day", "verified", "played_on"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    game_key: Mapped[str] = mapped_column(String(64))
    play_key: Mapped[str] = mapped_column(String(64))  # the day (daily games) or the run id (sandboxed games)
    played_on: Mapped[date] = mapped_column(Date)
    raw: Mapped[float] = mapped_column(Float)
    points: Mapped[int] = mapped_column(Integer)  # 0-100
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ImportedStats(Base):
    """Streaks and stats a player had saved in Westerndle before moving. Marked imported, kept out of scores."""

    __tablename__ = "imported_stats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    payload: Mapped[dict] = mapped_column(JSON)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class League(Base):
    __tablename__ = "leagues"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(60))
    code: Mapped[str] = mapped_column(String(8), unique=True, default=new_code)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class LeagueMember(Base):
    __tablename__ = "league_members"
    __table_args__ = (UniqueConstraint("league_id", "user_id", name="uq_league_member"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    league_id: Mapped[int] = mapped_column(ForeignKey("leagues.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Friendship(Base):
    """A friend request. It becomes a friendship when the other person accepts."""

    __tablename__ = "friendships"
    __table_args__ = (UniqueConstraint("requester_id", "addressee_id", name="uq_friend_pair"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    requester_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    addressee_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    accepted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


def make_engine(url: str):
    if url.startswith("sqlite"):
        return create_engine(url, connect_args={"check_same_thread": False})
    return create_engine(
        url,
        pool_pre_ping=True,  # a hosted database that was asleep drops its connections; test each before use
        pool_recycle=240,
        pool_size=5,
        max_overflow=5,
        # prepare_threshold=None: no server-side prepared statements, which connection poolers (Neon's pooled
        # endpoint) don't always support. connect_timeout: give a sleeping database time to wake up.
        connect_args={"prepare_threshold": None, "connect_timeout": 20},
    )


def init_db(engine) -> None:
    """Create any missing tables. Existing tables are never dropped or altered."""
    Base.metadata.create_all(engine)


def session_factory(engine):
    return sessionmaker(engine, expire_on_commit=False)
