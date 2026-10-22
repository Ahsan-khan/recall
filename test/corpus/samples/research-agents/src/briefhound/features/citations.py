"""Citation formatter: turns a pasted list of messy references into clean bibliography entries."""

from __future__ import annotations

from dataclasses import dataclass

from pydantic_ai import Agent, RunContext

from briefhound.models import CitationStyle, FormattedReference
from briefhound.settings import settings

STYLE_GUIDES: dict[str, str] = {
    "apa": "APA 7th edition",
    "mla": "MLA 9th edition",
    "chicago": "Chicago 17th edition (notes and bibliography)",
    "ieee": "IEEE",
}

CITATION_SYSTEM = """
You are a meticulous reference librarian. You turn messy references into clean bibliography entries.

Rules:
- Keep every detail you are given: authors, title, year, journal or publisher, volume, issue, pages, DOI and URL.
- Never invent a missing detail. Leave it out and add the name of the field to missing_fields.
- Fix capitalization and punctuation as the style requires, but never change the spelling of a name.
- Return one entry per reference, in the order you received them.
""".strip()


@dataclass
class CitationContext:
    """What the agent needs to know about the person asking."""

    style: CitationStyle
    locale: str = "en-US"


citation_agent = Agent(
    settings.citation_model,
    deps_type=CitationContext,
    output_type=list[FormattedReference],
    system_prompt=CITATION_SYSTEM,
    retries=2,
)


@citation_agent.system_prompt
def style_instructions(ctx: RunContext[CitationContext]) -> str:
    """The user's citation style and locale, which they choose in their account settings."""
    return (
        f"Format every entry in {STYLE_GUIDES[ctx.deps.style]} style. "
        f"Use {ctx.deps.locale} spelling and punctuation."
    )


def format_references(references: str, style: CitationStyle) -> list[FormattedReference]:
    """Formats a pasted reference list (one reference per line) in the requested style."""
    result = citation_agent.run_sync(
        f"Format each of these references. One reference per line:\n\n{references}",
        deps=CitationContext(style=style),
    )
    return result.output
