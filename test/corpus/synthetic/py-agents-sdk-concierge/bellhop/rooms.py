"""Rooms, guests, maintenance tickets and the guest message log, in SQLite."""

import sqlite3
from dataclasses import dataclass
from datetime import date

from bellhop.config import DB_PATH

_conn = sqlite3.connect(DB_PATH, check_same_thread=False)


@dataclass
class Guest:
    first_name: str
    room: str
    checkout_date: date


def guest_in_room(room: str) -> Guest | None:
    row = _conn.execute(
        "SELECT first_name, room, checkout_date FROM stays WHERE room = ? AND checked_out = 0", (room,)
    ).fetchone()
    if row is None:
        return None
    return Guest(row[0], row[1], date.fromisoformat(row[2]))


class TicketStore:
    def create(self, room: str, urgency: str, summary: str) -> int:
        cur = _conn.execute(
            "INSERT INTO tickets (room, urgency, summary, status) VALUES (?, ?, ?, 'open')",
            (room, urgency, summary),
        )
        _conn.commit()
        return int(cur.lastrowid)


class GuestLog:
    def create(self, room: str, direction: str, text: str) -> None:
        _conn.execute("INSERT INTO guest_log (room, direction, text) VALUES (?, ?, ?)", (room, direction, text))
        _conn.commit()


def checkouts_today() -> list[str]:
    rows = _conn.execute("SELECT room FROM stays WHERE checkout_date = date('now')").fetchall()
    return [r[0] for r in rows]


def do_not_disturb_rooms() -> list[str]:
    rows = _conn.execute("SELECT room FROM rooms WHERE dnd = 1").fetchall()
    return [r[0] for r in rows]
