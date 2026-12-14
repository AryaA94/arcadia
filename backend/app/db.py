"""SQLAlchemy models. PostgreSQL for development and production; SQLite for fast tests."""

from __future__ import annotations

import secrets
from datetime import UTC, date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, UniqueConstraint, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from sqlalchemy.sql import expression


class Base(DeclarativeBase):
    pass


def _now() -> datetime:
    return datetime.now(UTC)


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
    # "player" or "admin". Admin is granted only by ARCADIA_ADMIN_EMAILS (set at sign-in, and re-checked on every admin
    # request), never by any API, so nobody can promote themselves.
    role: Mapped[str] = mapped_column(String(16), default="player", server_default="player")
    # A suspended account can't sign in or use the site. The reason is kept for admins and never shown to others.
    banned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ban_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Whether friends see this player's scores and achievements in their activity feed.
    share_activity: Mapped[bool] = mapped_column(Boolean, default=True, server_default=expression.true())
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
        Index("ix_scores_game_created", "game_key", "created_at"),  # the store's popularity and trending counts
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
    # An admin can invalidate a score (cheating, a bug). The row stays, so the play can't be submitted again and the
    # decision is on record, but it no longer counts anywhere.
    invalidated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    invalidated_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)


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


class Favorite(Base):
    """A game a player starred. Shown in their library and as a filter in the store."""

    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("user_id", "game_key", name="uq_favorite"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    game_key: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Launch(Base):
    """A player opening a game that lives on its own site. (Hub-run games record their plays in game_sessions and arcade_runs.)"""

    __tablename__ = "launches"
    __table_args__ = (Index("ix_launches_user_at", "user_id", "at"), Index("ix_launches_game_at", "game_key", "at"))

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    game_key: Mapped[str] = mapped_column(String(64))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class PlaySession(Base):
    """One launch of a partner game through the Integration API (v1).

    The launch mints a single-use code (only its hash is stored). The partner's server exchanges the code, with its
    key, for this session's id, then submits one result against the id. Nothing about the score travels via the player.
    """

    __tablename__ = "play_sessions"
    __table_args__ = (Index("ix_play_sessions_user", "user_id"), Index("ix_play_sessions_created", "created_at"))

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    game_key: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))  # the code's expiry, then the session's once exchanged
    exchanged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    day: Mapped[date | None] = mapped_column(Date, nullable=True)  # the app's "today" when the code was exchanged
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    points: Mapped[int | None] = mapped_column(Integer, nullable=True)


class GameOverride(Base):
    """What an admin has switched at runtime for one game: hidden from players, or pinned to the store's carousel.

    Everything else about a game (name, artwork, text, scoring) lives in its manifest in the repository.
    """

    __tablename__ = "game_overrides"

    game_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=expression.true())
    featured: Mapped[bool | None] = mapped_column(Boolean, nullable=True)  # None = follow the manifest
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class XpEvent(Base):
    """One grant of XP. `ref` ("score:12" or "ach:first-win") makes every grant happen once. XP from a score that is
    later invalidated stops counting (see progress.total_xp)."""

    __tablename__ = "xp_events"
    __table_args__ = (UniqueConstraint("user_id", "ref", name="uq_xp_ref"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    ref: Mapped[str] = mapped_column(String(80))
    score_id: Mapped[int | None] = mapped_column(ForeignKey("scores.id"), nullable=True)
    amount: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class UserAchievement(Base):
    """An achievement a player holds. Only server code writes these, and only from verified results."""

    __tablename__ = "user_achievements"
    __table_args__ = (UniqueConstraint("user_id", "achievement_id", name="uq_user_achievement"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    achievement_id: Mapped[str] = mapped_column(String(80))  # "global:first-steps" or "<game>:<id>"
    earned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Notification(Base):
    """Something that happened that a player should know about. `data` holds ids and display names, never emails."""

    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(32))
    actor_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)  # who caused it, so deleting them removes it from others' inboxes
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Challenge(Base):
    """A friendly duel on one verified game for one day: whoever earns more verified points that day wins."""

    __tablename__ = "challenges"
    __table_args__ = (Index("ix_challenges_challenger", "challenger_id"), Index("ix_challenges_challenged", "challenged_id"))

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_key: Mapped[str] = mapped_column(String(64))
    challenger_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    challenged_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    day: Mapped[date] = mapped_column(Date)
    # pending -> accepted -> done | expired;  pending -> declined | cancelled
    status: Mapped[str] = mapped_column(String(16), default="pending")
    challenger_points: Mapped[int | None] = mapped_column(Integer, nullable=True)
    challenged_points: Mapped[int | None] = mapped_column(Integer, nullable=True)
    winner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Block(Base):
    """`blocker` doesn't want to hear from `blocked`: no friend requests either way, and any friendship is ended."""

    __tablename__ = "blocks"
    __table_args__ = (UniqueConstraint("blocker_id", "blocked_id", name="uq_block_pair"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    blocker_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    blocked_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Report(Base):
    """A player's report about another player or a league, for an admin to look at."""

    __tablename__ = "reports"
    __table_args__ = (Index("ix_reports_status", "status", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    reporter_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # emptied if the reporter deletes their account
    target_type: Mapped[str] = mapped_column(String(16))  # "user" or "league"
    target_id: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(24))
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="open")  # open | actioned | dismissed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    handled_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    handler_note: Mapped[str | None] = mapped_column(String(300), nullable=True)


class AuditLog(Base):
    """What privileged people did. Rows are only ever added. They hold ids, never emails or other personal details."""

    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_at", "at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # emptied if that account is deleted
    action: Mapped[str] = mapped_column(String(48))
    target_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    target_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    details: Mapped[dict] = mapped_column(JSON, default=dict)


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
