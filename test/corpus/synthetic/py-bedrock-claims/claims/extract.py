"""Pull structured fields out of a claim form with Claude on Bedrock (Converse API)."""

import json
import logging

from claims.aws import bedrock
from claims.config import settings
from claims.prompts import EXTRACT_SYSTEM, FIELD_GUIDE

log = logging.getLogger(__name__)

FIELDS = ("policy_number", "claimant_name", "incident_date", "incident_type", "amount_claimed", "police_report_number")


def extract_fields(form_text: str) -> dict:
    """The claim fields as a dict. Fields the model leaves out come back as None."""
    response = bedrock.converse(
        modelId=settings.extract_model_id,
        system=[{"text": EXTRACT_SYSTEM}, {"text": FIELD_GUIDE}],
        messages=[
            {
                "role": "user",
                "content": [
                    {"text": f"<claim_form>\n{form_text}\n</claim_form>\n\nReturn one JSON object with exactly these fields."},
                ],
            }
        ],
        inferenceConfig={"maxTokens": 1200, "temperature": 0},
    )
    text = response["output"]["message"]["content"][0]["text"]
    try:
        raw = json.loads(text)
    except json.JSONDecodeError:
        log.warning("Unreadable extraction answer: %r", text[:200])
        raw = {}
    return {name: raw.get(name) for name in FIELDS}
