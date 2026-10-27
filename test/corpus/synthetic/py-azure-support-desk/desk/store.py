"""Tickets and drafts in SQLite."""
import sqlite3

from desk.models import TicketIn
from desk.settings import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY,
    external_id TEXT UNIQUE NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    draft TEXT,
    handoff_note TEXT
);
"""


class TicketStore:
    def __init__(self, path: str) -> None:
        self.path = path
        with sqlite3.connect(self.path) as conn:
            conn.executescript(SCHEMA)

    def create(self, ticket: TicketIn, category: str) -> int:
        with sqlite3.connect(self.path) as conn:
            cur = conn.execute(
                "INSERT INTO tickets (external_id, category, priority) VALUES (?, ?, ?)",
                (ticket.external_id, category, ticket.priority),
            )
            return int(cur.lastrowid)

    def save_draft(self, ticket_id: int, draft: str, handoff_note: str | None = None) -> None:
        with sqlite3.connect(self.path) as conn:
            conn.execute(
                "UPDATE tickets SET draft = ?, handoff_note = ? WHERE id = ?", (draft, handoff_note, ticket_id)
            )


tickets = TicketStore(settings.database)
