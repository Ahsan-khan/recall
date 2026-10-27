"""Policies and claim history, read from the policy database."""

import sqlite3
from dataclasses import dataclass

from claimwise.config import DB_PATH

_conn = sqlite3.connect(DB_PATH, check_same_thread=False)


@dataclass
class Policy:
    number: str
    cover_type: str
    excess: int
    fast_track_limit: int


def load_policy(policy_number: str) -> Policy:
    row = _conn.execute(
        "SELECT number, cover_type, excess, fast_track_limit FROM policies WHERE number = ?",
        (policy_number,),
    ).fetchone()
    if row is None:
        raise KeyError(f"No policy {policy_number}")
    return Policy(*row)


def count_claims_last_year(policy_number: str) -> int:
    row = _conn.execute(
        "SELECT COUNT(*) FROM claims WHERE policy_number = ? AND opened_at >= date('now', '-12 months')",
        (policy_number,),
    ).fetchone()
    return int(row[0])


class ClaimNotes:
    """Free-text notes that adjusters add to a claim."""

    def create(self, claim_id: str, author: str, body: str) -> None:
        _conn.execute(
            "INSERT INTO claim_notes (claim_id, author, body) VALUES (?, ?, ?)",
            (claim_id, author, body),
        )
        _conn.commit()

    def for_claim(self, claim_id: str) -> list[dict]:
        rows = _conn.execute(
            "SELECT author, body FROM claim_notes WHERE claim_id = ? ORDER BY rowid", (claim_id,)
        ).fetchall()
        return [{"author": a, "body": b} for a, b in rows]


def claims_last_week() -> list[dict]:
    rows = _conn.execute(
        "SELECT id, postcode, peril, amount, reopened FROM claims WHERE opened_at >= date('now', '-7 days')"
    ).fetchall()
    keys = ("id", "postcode", "peril", "amount", "reopened")
    return [dict(zip(keys, row)) for row in rows]
