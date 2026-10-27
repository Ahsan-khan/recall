"""HTTP API used by the adjusters' portal."""

from fastapi import FastAPI, HTTPException, UploadFile
from pydantic import BaseModel

from claims import db
from claims.extract import extract_fields
from claims.letters import draft_decision_letter
from claims.queue import enqueue_review, store_form
from claims.summary import write_adjuster_summary

app = FastAPI(title="ClaimDesk")


class NewClaim(BaseModel):
    policy_number: str
    description: str


class FormText(BaseModel):
    form_text: str


class DecisionIn(BaseModel):
    claimant_name: str
    decision: str
    adjuster_notes: str


@app.post("/claims")
def open_claim(body: NewClaim):
    return {"claim_id": db.create_claim(body.policy_number, body.description)}


@app.post("/claims/{claim_id}/form")
async def upload_form(claim_id: str, form: UploadFile):
    key = store_form(claim_id, form.filename or "form.pdf", await form.read())
    return {"key": key}


@app.post("/claims/{claim_id}/extract")
def extract_claim(claim_id: str, body: FormText):
    if db.get_claim(claim_id) is None:
        raise HTTPException(status_code=404, detail="Unknown claim")
    fields = extract_fields(body.form_text)
    db.save_fields(claim_id, fields)
    summary = write_adjuster_summary(claim_id)
    db.save_summary(claim_id, summary)
    enqueue_review(claim_id)
    return {"fields": fields, "summary": summary}


@app.post("/claims/{claim_id}/letter")
def decision_letter(claim_id: str, body: DecisionIn):
    if db.get_claim(claim_id) is None:
        raise HTTPException(status_code=404, detail="Unknown claim")
    letter = draft_decision_letter(body.claimant_name, body.decision, body.adjuster_notes)
    return {"draft": letter}
