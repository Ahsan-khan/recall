"""The state that flows through the planning graph."""

from typing import TypedDict


class TripState(TypedDict, total=False):
    destination: str
    start_date: str
    end_date: str
    interests: list[str]
    daily_budget: int
    currency: str
    research_notes: str
    itinerary: str
    reviewed: bool
