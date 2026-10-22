"""Small helpers with no better home."""

from __future__ import annotations

import uuid
from datetime import date, timedelta


def new_report_id() -> str:
    """A short, URL-safe report id such as rep_3f9c2a71b0de."""
    return f"rep_{uuid.uuid4().hex[:12]}"


def week_start(day: date) -> date:
    """The Monday of the week that contains `day`."""
    return day - timedelta(days=day.weekday())


def last_week_start(today: date | None = None) -> date:
    """The Monday of last week, the week the Friday digest covers."""
    return week_start(today or date.today()) - timedelta(days=7)
