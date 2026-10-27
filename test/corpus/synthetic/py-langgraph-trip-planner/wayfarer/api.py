"""The HTTP API."""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from wayfarer.concierge import ask_concierge
from wayfarer.graph import plan_trip
from wayfarer.storage import TripStore

app = FastAPI(title="Wayfarer")
trips = TripStore()


class TripRequest(BaseModel):
    destination: str
    start_date: str
    end_date: str
    interests: list[str] = Field(default_factory=list)
    daily_budget: int = 150
    currency: str = "EUR"


class QuestionRequest(BaseModel):
    question: str


@app.post("/trips")
def create_trip(body: TripRequest) -> dict:
    request = body.model_dump()
    state = plan_trip(request)
    trip_id = trips.create(destination=body.destination, request=request, itinerary=state["itinerary"])
    return {"id": trip_id, "itinerary": state["itinerary"]}


@app.get("/trips/{trip_id}")
def get_trip(trip_id: str) -> dict:
    trip = trips.get(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="No trip with that id.")
    return trip


@app.post("/trips/{trip_id}/questions")
def ask_question(trip_id: str, body: QuestionRequest) -> dict:
    if trips.get(trip_id) is None:
        raise HTTPException(status_code=404, detail="No trip with that id.")
    return {"answer": ask_concierge(trip_id, body.question)}
