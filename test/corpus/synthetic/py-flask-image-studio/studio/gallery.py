"""The gallery: one SQLite table of renders and the PNG files on disk."""
import sqlite3
from pathlib import Path

from studio import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS renders (
    id INTEGER PRIMARY KEY,
    subject TEXT NOT NULL,
    size TEXT NOT NULL,
    caption_tone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    image_path TEXT,
    caption TEXT,
    note TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(config.DATABASE)
    conn.row_factory = sqlite3.Row
    return conn


def init() -> None:
    config.MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    with _connect() as conn:
        conn.executescript(SCHEMA)


def create(subject: str, size: str, caption_tone: str) -> int:
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO renders (subject, size, caption_tone) VALUES (?, ?, ?)", (subject, size, caption_tone)
        )
        return int(cur.lastrowid)


def update(render_id: int, **fields: str) -> None:
    columns = ", ".join(f"{name} = ?" for name in fields)
    with _connect() as conn:
        conn.execute(f"UPDATE renders SET {columns} WHERE id = ?", (*fields.values(), render_id))


def recent(limit: int = 30) -> list[sqlite3.Row]:
    with _connect() as conn:
        return conn.execute("SELECT * FROM renders ORDER BY id DESC LIMIT ?", (limit,)).fetchall()


def save_png(render_id: int, png: bytes) -> Path:
    path = config.MEDIA_DIR / f"render-{render_id}.png"
    path.write_bytes(png)
    return path
