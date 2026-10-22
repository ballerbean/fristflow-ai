from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

_current_actor: ContextVar[str] = ContextVar("content_audit_actor", default="system")


def get_current_actor() -> str:
    return _current_actor.get()


@contextmanager
def audit_actor(actor: str | None) -> Iterator[None]:
    token = _current_actor.set((actor or "system")[:100])
    try:
        yield
    finally:
        _current_actor.reset(token)
