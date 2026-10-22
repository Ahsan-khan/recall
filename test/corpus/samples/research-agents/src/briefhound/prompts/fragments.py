"""Prompt fragments that several steps share. Change them here, once."""

import textwrap

HOUSE_STYLE = textwrap.dedent("""\
    House style:
    - Write for a smart reader who is new to the topic. Define each technical term the first time it appears.
    - Lead with the answer, then the evidence. Prefer short sentences and concrete numbers with units and dates.
    - Use the active voice. Avoid hype words such as "revolutionary", "game-changing" and "unprecedented".
    - Use sentence-case headings. Use bullet lists only for items that are truly parallel.
    """)

CITATION_RULES = textwrap.dedent("""\
    Citation rules:
    - End every factual claim with the marker of its source, such as [S3]. Markers refer to the numbered source list.
    - Cite only sources from that list. Never invent a source, a quote, a URL or a number.
    - When sources disagree, say so and cite each side.
    - If no source supports a claim, cut the claim or label it "(unverified)".
    """)
