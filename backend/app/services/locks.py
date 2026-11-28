"""In-process locks keyed by a value (a TUM Live stream ID, a question ID)."""

import threading
from collections.abc import Hashable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field


@dataclass(slots=True)
class _Entry:
    lock: threading.Lock = field(default_factory=threading.Lock)
    users: int = 0


class KeyedLocks[K: Hashable]:
    """One mutex per key, created on first use and dropped when nobody holds or
    waits for it, so the table doesn't grow with every key ever seen."""

    def __init__(self) -> None:
        self._guard = threading.Lock()
        self._entries: dict[K, _Entry] = {}

    @contextmanager
    def hold(self, key: K, *, timeout: float = -1) -> Iterator[bool]:
        """Hold the lock for ``key``; yields whether it was acquired.

        ``timeout=-1`` waits indefinitely, ``0`` only tries once.
        """
        with self._guard:
            entry = self._entries.get(key)
            if entry is None:
                entry = self._entries[key] = _Entry()
            entry.users += 1
        acquired = entry.lock.acquire(timeout=timeout)
        try:
            yield acquired
        finally:
            if acquired:
                entry.lock.release()
            with self._guard:
                entry.users -= 1
                if entry.users == 0:
                    del self._entries[key]
