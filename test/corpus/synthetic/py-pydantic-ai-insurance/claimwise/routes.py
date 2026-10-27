"""The HTTP API used by the claims team's dashboard."""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from claimwise.agents import assess_claim
from claimwise.policies import ClaimNotes

app = FastAPI(title="Claimwise")
notes = ClaimNotes()


class AssessRequest(BaseModel):
    policy_number: str
    description: str


class NoteRequest(BaseModel):
    author: str
    body: str


@app.post("/claims/{claim_id}/assess")
def post_assess(claim_id: str, body: AssessRequest) -> dict:
    try:
        assessment = assess_claim(body.description, body.policy_number)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown policy number.")
    notes.create(claim_id=claim_id, author="claimwise", body=f"Recommended: {assessment.decision.value}. {assessment.reason}")
    return assessment.model_dump()


@app.post("/claims/{claim_id}/notes")
def post_note(claim_id: str, body: NoteRequest) -> dict:
    notes.create(claim_id=claim_id, author=body.author, body=body.body)
    return {"ok": True}


@app.get("/claims/{claim_id}/notes")
def get_notes(claim_id: str) -> list[dict]:
    return notes.for_claim(claim_id)
