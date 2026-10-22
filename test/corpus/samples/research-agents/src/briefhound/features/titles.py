"""Title suggestions for a report summary.

We are A/B testing a punchier prompt (flags.PUNCHY_TITLES): each user gets one of the two
system prompts below, and the web app logs which title they pick.
"""

from __future__ import annotations

import re
import textwrap

from briefhound import flags
from briefhound.llm import complete

TITLE_SYSTEM = textwrap.dedent("""\
    You write titles for research reports.

    A good title:
    - names the subject and the main finding, not just the topic;
    - is at most 12 words long;
    - uses plain words: no puns, no clickbait, no questions;
    - never claims more than the summary supports.

    Return exactly five titles, one per line, numbered 1 to 5. No other text.
    """)

TITLE_SYSTEM_PUNCHY = textwrap.dedent("""\
    You write short, vivid titles for research reports.

    A good title:
    - leads with a strong verb or a concrete number;
    - is at most 8 words long;
    - stays strictly faithful to the summary: no hype, no clickbait, no questions.

    Return exactly five titles, one per line, numbered 1 to 5. No other text.
    """)

_NUMBERING = re.compile(r"^\s*\d+[.)]\s*")


def build_title_request(summary: str) -> str:
    """The user message: the summary that the titles must stay faithful to."""
    return f"Report summary:\n\n{summary}\n\nWrite the five titles now."


def parse_titles(reply: str) -> list[str]:
    """Turns the model's numbered list into clean titles, dropping blank lines and numbering."""
    titles = [_NUMBERING.sub("", line).strip().strip('"') for line in reply.splitlines()]
    return [title for title in titles if title][:5]


def suggest_titles(summary: str, user_id: str) -> list[str]:
    """Five title ideas for a report, from the prompt variant this user is assigned to."""
    variant = flags.variant_for(user_id, flags.PUNCHY_TITLES)
    system_prompt = TITLE_SYSTEM_PUNCHY if variant == "punchy" else TITLE_SYSTEM
    reply = complete(system_prompt, build_title_request(summary), temperature=0.8, max_tokens=300)
    return parse_titles(reply)
