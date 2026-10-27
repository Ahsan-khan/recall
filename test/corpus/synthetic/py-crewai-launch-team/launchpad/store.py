"""Saved launches, in SQLite."""

import sqlite3
from datetime import datetime, timezone

from launchpad.config import DB_PATH


class LaunchStore:
    def __init__(self, path: str = DB_PATH) -> None:
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS launches ("
            "id INTEGER PRIMARY KEY, topic TEXT, audience TEXT, launch_date TEXT, copy TEXT, created_at TEXT)"
        )

    def create(self, topic: str, audience: str, launch_date: str, copy: str) -> int:
        cur = self.conn.execute(
            "INSERT INTO launches (topic, audience, launch_date, copy, created_at) VALUES (?, ?, ?, ?, ?)",
            (topic, audience, launch_date, copy, datetime.now(timezone.utc).isoformat()),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def recent(self, limit: int = 20) -> list[dict]:
        rows = self.conn.execute(
            "SELECT id, topic, audience, launch_date, created_at FROM launches ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        keys = ("id", "topic", "audience", "launch_date", "created_at")
        return [dict(zip(keys, row)) for row in rows]
