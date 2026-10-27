"""Thumbs up / thumbs down on answers, so the People team can see which pages need work."""

import sqlite3

from pagekeeper.config import FEEDBACK_DB


class FeedbackStore:
    def __init__(self, path: str = FEEDBACK_DB) -> None:
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY, question TEXT, answer TEXT, helpful INTEGER)"
        )

    def create(self, question: str, answer: str, helpful: bool) -> int:
        cur = self.conn.execute(
            "INSERT INTO feedback (question, answer, helpful) VALUES (?, ?, ?)",
            (question, answer, int(helpful)),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def unhelpful(self, limit: int = 50) -> list[dict]:
        rows = self.conn.execute(
            "SELECT question, answer FROM feedback WHERE helpful = 0 ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [{"question": q, "answer": a} for q, a in rows]
