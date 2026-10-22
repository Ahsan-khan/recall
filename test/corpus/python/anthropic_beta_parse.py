# Case: anthropic_beta_parse
# Tests: the beta namespace (client.beta.messages.create with betas=) and messages.parse
# with a Pydantic output format.
# Expected: SPEC 3 lists beta.messages.* and .parse as the same Anthropic messages API, so
# both calls are found, each with its literal texts. The Pydantic class is not a prompt.
from anthropic import Anthropic
from pydantic import BaseModel

client = Anthropic()


class Contact(BaseModel):
    name: str
    email: str


beta_reply = client.beta.messages.create(
    model="claude-sonnet-4-5",
    max_tokens=1024,
    betas=["context-management-2025-06-27"],
    system="You summarise long threads.",
    messages=[{"role": "user", "content": "Summarise the thread above."}],
)

parsed = client.messages.parse(
    model="claude-sonnet-4-5",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Extract the contact: Jane Doe, jane@example.com"}],
    output_format=Contact,
)
