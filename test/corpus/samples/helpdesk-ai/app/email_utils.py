"""Helpers for inbound email: cleaning up bodies and reading the sender."""

import re
from email.utils import parseaddr

# "On Mon, Oct 19, 2026 at 9:41 AM Tallyfern Support <support@tallyfern.example> wrote:"
_QUOTE_HEADER = re.compile(r"^On .+ wrote:\s*$", re.MULTILINE)
# The standard signature separator: two dashes and an optional space, alone on a line.
_SIGNATURE = re.compile(r"^-- ?$", re.MULTILINE)


def strip_quoted_reply(text: str) -> str:
    """Keep only what the customer just wrote: drop the quoted thread and the signature."""
    for pattern in (_QUOTE_HEADER, _SIGNATURE):
        match = pattern.search(text)
        if match:
            text = text[: match.start()]
    lines = [line for line in text.splitlines() if not line.startswith(">")]
    return "\n".join(lines).strip()


def parse_sender(header: str) -> tuple[str, str]:
    """Split a From header into (name, email). The name falls back to the part before the @."""
    name, email = parseaddr(header)
    email = email.strip().lower()
    return (name.strip() or email.split("@")[0]), email
