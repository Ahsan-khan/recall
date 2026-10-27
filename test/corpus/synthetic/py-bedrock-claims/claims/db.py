"""Claims storage (SQLite in development, the same schema on RDS in production)."""

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from claims.config import settings


@dataclass
class Claim:
    claim_id: str
    policy_number: str
    filed_at: datetime
    incident_date: str | None
    amount_claimed: float | None
    description: str
    status: str = "new"


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.database_path, detect_types=sqlite3.PARSE_DECLTYPES)
    conn.row_factory = sqlite3.Row
    return conn


def _to_claim(row: sqlite3.Row) -> Claim:
    return Claim(
        claim_id=row["claim_id"],
        policy_number=row["policy_number"],
        filed_at=datetime.fromisoformat(row["filed_at"]),
        incident_date=row["incident_date"],
        amount_claimed=row["amount_claimed"],
        description=row["description"],
        status=row["status"],
    )


def create_claim(policy_number: str, description: str) -> str:
    claim_id = "CL-" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
    with closing(_connect()) as conn, conn:
        conn.execute(
            "INSERT INTO claims (claim_id, policy_number, filed_at, description, status) VALUES (?, ?, ?, ?, 'new')",
            (claim_id, policy_number, datetime.now(timezone.utc).isoformat(), description),
        )
    return claim_id


def get_claim(claim_id: str) -> Claim | None:
    with closing(_connect()) as conn:
        row = conn.execute("SELECT * FROM claims WHERE claim_id = ?", (claim_id,)).fetchone()
    return _to_claim(row) if row else None


def claims_filed_since(hours: int) -> list[Claim]:
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    with closing(_connect()) as conn:
        rows = conn.execute("SELECT * FROM claims WHERE filed_at >= ? ORDER BY filed_at", (since,)).fetchall()
    return [_to_claim(row) for row in rows]


def save_fields(claim_id: str, fields: dict) -> None:
    with closing(_connect()) as conn, conn:
        conn.execute("UPDATE claims SET fields_json = ? WHERE claim_id = ?", (json.dumps(fields), claim_id))


def get_fields(claim_id: str) -> dict:
    with closing(_connect()) as conn:
        row = conn.execute("SELECT fields_json FROM claims WHERE claim_id = ?", (claim_id,)).fetchone()
    return json.loads(row["fields_json"]) if row and row["fields_json"] else {}


def save_summary(claim_id: str, summary: str) -> None:
    with closing(_connect()) as conn, conn:
        conn.execute("UPDATE claims SET summary = ? WHERE claim_id = ?", (summary, claim_id))


def flag_for_review(claim_id: str, signals: list[dict]) -> None:
    with closing(_connect()) as conn, conn:
        conn.execute(
            "UPDATE claims SET status = 'siu_review', signals_json = ? WHERE claim_id = ?",
            (json.dumps(signals), claim_id),
        )
