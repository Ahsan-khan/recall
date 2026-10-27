"""Data shapes shared by the agents and the API."""

from datetime import date
from enum import Enum

from pydantic import BaseModel, Field


class Decision(str, Enum):
    FAST_TRACK = "fast_track"
    ADJUSTER = "adjuster"
    MORE_INFO = "more_info"


class Assessment(BaseModel):
    decision: Decision
    peril: str = Field(description="water, fire, theft, storm, accidental damage or other")
    estimated_amount: float | None = None
    reason: str


class ClaimForm(BaseModel):
    policy_number: str
    policyholder_name: str
    loss_date: date | None = None
    address: str
    description: str
    amount_claimed: float | None = None
    currency: str = "GBP"


class PerilLabel(BaseModel):
    peril: str
    confidence: float = Field(ge=0, le=1)
