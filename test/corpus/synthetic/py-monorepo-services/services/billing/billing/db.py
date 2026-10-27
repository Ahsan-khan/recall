"""Invoice queries (Postgres)."""

import os
from dataclasses import dataclass
from datetime import date

import psycopg


@dataclass
class OverdueInvoice:
    number: str
    customer_name: str
    customer_phone: str
    due_date: date
    amount_due: float
    days_overdue: int


def overdue_invoices(min_days: int) -> list[OverdueInvoice]:
    with psycopg.connect(os.environ["BILLING_DATABASE_URL"]) as conn:
        rows = conn.execute(
            """
            SELECT i.number, c.name, c.phone, i.due_date, i.amount_due, CURRENT_DATE - i.due_date
            FROM invoices i JOIN customers c ON c.id = i.customer_id
            WHERE i.status = 'open' AND CURRENT_DATE - i.due_date >= %s
            ORDER BY i.due_date
            """,
            (min_days,),
        ).fetchall()
    return [OverdueInvoice(*row) for row in rows]
