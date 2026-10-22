# Case: annotated_constants
# Tests: module constants written as annotated assignments (NAME: Final = "...", NAME: str = "...").
# Expected: an annotated assignment with a value is a single module-level assignment, so both
# names resolve to their literals (SPEC 5, names).
from typing import Final

from openai import OpenAI

client = OpenAI()

SYSTEM_PROMPT: Final = "You are a careful legal assistant."
DISCLAIMER: str = "This is not legal advice."

client.responses.create(model="gpt-5", instructions=SYSTEM_PROMPT, input=DISCLAIMER + " Summarise the lease.")
