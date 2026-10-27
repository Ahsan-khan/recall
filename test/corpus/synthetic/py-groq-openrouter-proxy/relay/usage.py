"""Per-endpoint usage counters, for the monthly bill split."""
import sqlite3
import time

from relay.config import settings


class UsageLog:
    def __init__(self, path: str) -> None:
        self.path = path
        with sqlite3.connect(self.path) as conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS usage (ts REAL, endpoint TEXT, backend TEXT, chars INTEGER)"
            )

    def create(self, endpoint: str, backend: str, chars: int) -> None:
        with sqlite3.connect(self.path) as conn:
            conn.execute("INSERT INTO usage VALUES (?, ?, ?, ?)", (time.time(), endpoint, backend, chars))

    def totals(self) -> list[tuple[str, int]]:
        with sqlite3.connect(self.path) as conn:
            return conn.execute("SELECT endpoint, SUM(chars) FROM usage GROUP BY endpoint").fetchall()


usage = UsageLog(settings.usage_db)
