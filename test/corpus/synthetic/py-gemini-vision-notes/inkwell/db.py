"""SQLite storage for notebooks, pages and tags."""

import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone

from inkwell.config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS pages (
    id INTEGER PRIMARY KEY,
    notebook_id INTEGER NOT NULL,
    title TEXT,
    markdown TEXT NOT NULL,
    source_name TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tags (
    page_id INTEGER NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (page_id, tag)
);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.database_path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def add_page(notebook_id: int, markdown: str, source_name: str | None = None) -> int:
    with closing(connect()) as conn, conn:
        cur = conn.execute(
            "INSERT INTO pages (notebook_id, markdown, source_name, created_at) VALUES (?, ?, ?, ?)",
            (notebook_id, markdown, source_name, _now()),
        )
        return cur.lastrowid


def create_note(notebook_id: int, title: str, markdown: str) -> int:
    with closing(connect()) as conn, conn:
        cur = conn.execute(
            "INSERT INTO pages (notebook_id, title, markdown, created_at) VALUES (?, ?, ?, ?)",
            (notebook_id, title, markdown, _now()),
        )
        return cur.lastrowid


def get_page(page_id: int) -> sqlite3.Row | None:
    with closing(connect()) as conn:
        return conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()


def save_tags(page_id: int, tags: list[str]) -> None:
    with closing(connect()) as conn, conn:
        conn.executemany(
            "INSERT OR IGNORE INTO tags (page_id, tag) VALUES (?, ?)",
            [(page_id, tag) for tag in tags],
        )


def export_markdown(days: int) -> str:
    """Every page written in the last `days` days, oldest first, each under its date."""
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    with closing(connect()) as conn:
        rows = conn.execute(
            "SELECT created_at, markdown FROM pages WHERE created_at >= ? ORDER BY created_at",
            (since,),
        ).fetchall()
    return "\n\n---\n\n".join(f"[{row['created_at'][:10]}]\n{row['markdown']}" for row in rows)
