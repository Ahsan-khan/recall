"""Tools the concierge can call. Both read from the cached data files."""

import json
from pathlib import Path

from langchain_core.tools import tool

from wayfarer.config import DATA_DIR


def _load(name: str) -> list[dict]:
    path = Path(DATA_DIR) / name
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


@tool
def search_flights(origin: str, destination: str, date: str) -> str:
    """Search direct flights between two airports on a date. Airports are IATA codes such as LIS or BER."""
    flights = [
        f
        for f in _load("flights.json")
        if f["origin"] == origin and f["destination"] == destination and f["date"] == date
    ]
    if not flights:
        return "No direct flights found."
    return "\n".join(f"{f['carrier']} {f['number']} departs {f['departs']}, {f['price']} EUR" for f in flights)


@tool
def check_weather(city: str, date: str) -> str:
    """Get the forecast for a city on a date, in Celsius."""
    for day in _load("forecast.json"):
        if day["city"].lower() == city.lower() and day["date"] == date:
            return f"{day['summary']}, high {day['high']} C, low {day['low']} C, rain {day['rain']}%"
    return "No forecast yet for that date."
