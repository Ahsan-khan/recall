"""Chat history, kept in SQLite so the docs team can review what developers ask."""

import sqlite3
import time

from docsqa.config import settings


class ChatLog:
    """One row per message: who said it, in which session, and when."""

    def __init__(self, path: str = settings.history_db) -> None:
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS messages ("
            "id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, created_at REAL)"
        )

    def create(self, session_id: str, role: str, content: str) -> int:
        cur = self.conn.execute(
            "INSERT INTO messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)",
            (session_id, role, content, time.time()),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def messages(self, session_id: str) -> list[dict]:
        rows = self.conn.execute(
            "SELECT role, content, created_at FROM messages WHERE session_id = ? ORDER BY id",
            (session_id,),
        ).fetchall()
        return [{"role": r[0], "content": r[1], "created_at": r[2]} for r in rows]

    def history_text(self, session_id: str, limit: int = 6) -> str:
        """The last few turns as plain text, for rewriting follow-up questions."""
        turns = self.messages(session_id)[-limit:]
        return "\n".join(f"{t['role']}: {t['content']}" for t in turns)
