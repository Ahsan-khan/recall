"""The cost ledger and the triage history, in SQLite."""

import json
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta, timezone

from config import settings


class Ledger:
    """One row per model call: route, model and cost in USD."""

    def __init__(self, path: str):
        self.path = path

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS calls (at TEXT, route TEXT, model TEXT, cost REAL)"
        )
        return conn

    def create(self, route: str, model: str, cost: float) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO calls VALUES (?, ?, ?, ?)",
                (datetime.now(timezone.utc).isoformat(), route, model, cost),
            )

    def totals(self, days: int) -> dict:
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT route, COUNT(*), SUM(cost) FROM calls WHERE at >= ? GROUP BY route", (since,)
            ).fetchall()
        return {route: {"calls": n, "usd": round(total or 0, 4)} for route, n, total in rows}


ledger = Ledger(settings.usage_db)


def save_triage(result: dict) -> None:
    with closing(sqlite3.connect(settings.usage_db)) as conn, conn:
        conn.execute("CREATE TABLE IF NOT EXISTS triage (day TEXT, category TEXT, payload TEXT)")
        conn.execute(
            "INSERT INTO triage VALUES (?, ?, ?)",
            (date.today().isoformat(), result.get("category", "other"), json.dumps(result)),
        )


def open_ticket_counts() -> dict:
    """Tickets triaged today and yesterday, by category."""
    today = date.today()
    counts = {"today": {}, "yesterday": {}}
    with closing(sqlite3.connect(settings.usage_db)) as conn:
        for label, day in (("today", today), ("yesterday", today - timedelta(days=1))):
            for category, n in conn.execute(
                "SELECT category, COUNT(*) FROM triage WHERE day = ? GROUP BY category", (day.isoformat(),)
            ):
                counts[label][category] = n
    return counts
