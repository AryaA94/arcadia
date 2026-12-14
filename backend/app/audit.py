"""The audit trail: one row per privileged action, written in the same transaction as the action itself."""

from __future__ import annotations

from .db import AuditLog, User


def audit(s, actor: User | None, action: str, target_type: str | None = None, target_id: int | None = None, **details) -> None:
    """Record who did what. `details` must be small and free of personal data (ids and reasons, not emails)."""
    s.add(AuditLog(actor_id=actor.id if actor else None, action=action, target_type=target_type, target_id=target_id, details=details))
