# Project: py-text-files (reports.py)
# Tests: the shared constant used by a third call site, in a second file, through another SDK.
# Expected: the instructions part is the BRAND_VOICE literal from constants.py (shared with two
# calls in app.py); "summary" is a placeholder.
from openai import OpenAI

from constants import BRAND_VOICE

client = OpenAI()


def weekly_report(summary):
    return client.responses.create(model="gpt-5", instructions=BRAND_VOICE, input=summary)
