"""The ticket payload the help desk posts to our webhook."""
from typing import Literal

from pydantic import BaseModel, EmailStr, Field


class TicketIn(BaseModel):
    external_id: str
    customer_name: str
    customer_email: EmailStr
    subject: str = Field(max_length=300)
    body: str = Field(max_length=20000)
    appliance: str = "not given"
    priority: Literal["low", "normal", "urgent"] = "normal"
