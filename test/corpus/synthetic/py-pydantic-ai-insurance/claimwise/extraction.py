"""Reads OCR'd claim forms into structured fields with Instructor.

The OCR worker (a separate service) imports these functions; nothing in this repo calls them.
"""

import instructor
from openai import OpenAI

from claimwise.config import EXTRACTION_MODEL, OPENAI_API_KEY, PERIL_MODEL
from claimwise.models import ClaimForm, PerilLabel

client = instructor.from_openai(OpenAI(api_key=OPENAI_API_KEY))
peril_client = instructor.from_provider(PERIL_MODEL)

EXTRACTION_SYSTEM = """You extract structured data from home insurance claim forms.
Copy names, dates, amounts and addresses exactly as written. Use ISO dates (YYYY-MM-DD).
If a field is missing or unreadable, leave it empty; never guess.
Amounts are in GBP unless the form names another currency."""


def extract_claim_form(form_text: str) -> ClaimForm:
    """Turns the text of one claim form into a ClaimForm."""
    return client.chat.completions.create(
        model=EXTRACTION_MODEL,
        response_model=ClaimForm,
        max_retries=2,
        messages=[
            {"role": "system", "content": EXTRACTION_SYSTEM},
            {"role": "user", "content": f"Claim form text:\n\n{form_text}"},
        ],
    )


def classify_peril(summary: str) -> PerilLabel:
    """Labels the cause of a loss from a one-paragraph summary."""
    return peril_client.create(
        response_model=PerilLabel,
        max_tokens=100,
        messages=[
            {
                "role": "user",
                "content": "Which peril caused this loss? Choose one of: water, fire, theft, storm, accidental damage, other. "
                "Give your confidence from 0 to 1.\n\n" + summary,
            }
        ],
    )
