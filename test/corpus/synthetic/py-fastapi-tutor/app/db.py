"""SQLite storage for sessions, chat messages and quizzes."""
import sqlite3
from dataclasses import dataclass

from app.config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    student_name TEXT NOT NULL,
    year_group TEXT NOT NULL,
    started_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    author TEXT NOT NULL,
    body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quizzes (
    id INTEGER PRIMARY KEY,
    session_id INTEGER REFERENCES sessions(id),
    body TEXT NOT NULL,
    starter INTEGER NOT NULL DEFAULT 0
);
"""


@dataclass
class Student:
    first_name: str
    year_group: str


class SessionStore:
    def __init__(self, path: str) -> None:
        self.path = path

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        return conn

    def create(self, student_name: str, year_group: str) -> int:
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO sessions (student_name, year_group) VALUES (?, ?)", (student_name, year_group)
            )
            return int(cur.lastrowid)

    def exists(self, session_id: int) -> bool:
        with self._connect() as conn:
            return conn.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,)).fetchone() is not None

    def add_message(self, session_id: int, author: str, body: str) -> None:
        with self._connect() as conn:
            conn.execute("INSERT INTO messages (session_id, author, body) VALUES (?, ?, ?)", (session_id, author, body))

    def student_for(self, session_id: int) -> Student:
        with self._connect() as conn:
            row = conn.execute("SELECT student_name, year_group FROM sessions WHERE id = ?", (session_id,)).fetchone()
        return Student(first_name=row["student_name"].split()[0], year_group=row["year_group"])

    def transcript(self, session_id: int) -> str:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT author, body FROM messages WHERE session_id = ? ORDER BY id", (session_id,)
            ).fetchall()
        return "\n".join(f"{row['author']}: {row['body']}" for row in rows)

    def save_quiz(self, session_id: int | None, body: str, starter: bool = False) -> None:
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO quizzes (session_id, body, starter) VALUES (?, ?, ?)", (session_id, body, int(starter))
            )

    def has_starter_quizzes(self) -> bool:
        with self._connect() as conn:
            return conn.execute("SELECT 1 FROM quizzes WHERE starter = 1").fetchone() is not None


def init_db() -> None:
    with sqlite3.connect(settings.database_path) as conn:
        conn.executescript(SCHEMA)


store = SessionStore(settings.database_path)
