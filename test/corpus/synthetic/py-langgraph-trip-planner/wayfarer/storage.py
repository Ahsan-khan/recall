"""Saved trips, in SQLite."""

import json
import sqlite3
import uuid

from wayfarer.config import DB_PATH


class TripStore:
    def __init__(self, path: str = DB_PATH) -> None:
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, destination TEXT, request TEXT, itinerary TEXT)"
        )

    def create(self, destination: str, request: dict, itinerary: str) -> str:
        trip_id = uuid.uuid4().hex[:12]
        self.conn.execute(
            "INSERT INTO trips (id, destination, request, itinerary) VALUES (?, ?, ?, ?)",
            (trip_id, destination, json.dumps(request), itinerary),
        )
        self.conn.commit()
        return trip_id

    def get(self, trip_id: str) -> dict | None:
        row = self.conn.execute(
            "SELECT id, destination, request, itinerary FROM trips WHERE id = ?", (trip_id,)
        ).fetchone()
        if row is None:
            return None
        return {"id": row[0], "destination": row[1], "request": json.loads(row[2]), "itinerary": row[3]}
