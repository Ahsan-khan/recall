"""SQLite storage for reports and per-workspace settings."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from datetime import date
from functools import lru_cache
from pathlib import Path

from briefhound.models import Report
from briefhound.settings import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS reports (
    id           TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    question     TEXT NOT NULL,
    audience     TEXT NOT NULL,
    status       TEXT NOT NULL,
    markdown     TEXT NOT NULL DEFAULT '',
    summary      TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_by_workspace ON reports (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS workspace_settings (
    workspace_id TEXT NOT NULL,
    key          TEXT NOT NULL,
    value        TEXT NOT NULL,
    updated_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (workspace_id, key)
);
"""


class ReportStore:
    """A small repository over SQLite. Each call opens its own connection, so threads can share it."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self._connect()) as conn:
            conn.executescript(SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        return conn

    def save_report(self, report: Report) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO reports VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    report.id,
                    report.workspace_id,
                    report.question,
                    report.audience,
                    report.status,
                    report.markdown,
                    report.summary,
                    report.created_at.isoformat(),
                ),
            )

    def get_report(self, report_id: str) -> Report | None:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
        return Report(**dict(row)) if row else None

    def set_status(self, report_id: str, status: str) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute("UPDATE reports SET status = ? WHERE id = ?", (status, report_id))

    def finished_between(self, start: date, end: date) -> list[Report]:
        """Reports that finished in [start, end), oldest first."""
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT * FROM reports WHERE status = 'done' AND created_at >= ? AND created_at < ? "
                "ORDER BY created_at",
                (start.isoformat(), end.isoformat()),
            ).fetchall()
        return [Report(**dict(row)) for row in rows]

    def workspace_setting(self, workspace_id: str, key: str, default: str = "") -> str:
        """One workspace setting, such as the summary preferences a workspace admin typed in."""
        with closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT value FROM workspace_settings WHERE workspace_id = ? AND key = ?",
                (workspace_id, key),
            ).fetchone()
        return row["value"] if row else default

    def set_workspace_setting(self, workspace_id: str, key: str, value: str) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO workspace_settings (workspace_id, key, value) VALUES (?, ?, ?) "
                "ON CONFLICT (workspace_id, key) DO UPDATE SET value = excluded.value, "
                "updated_at = CURRENT_TIMESTAMP",
                (workspace_id, key, value),
            )


@lru_cache(maxsize=1)
def get_store() -> ReportStore:
    """The process-wide store, opened on first use."""
    return ReportStore(settings.database_path)
