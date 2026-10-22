"""Prompt templates for the report workflow (workflows/report_graph.py).

The {variables} in each template are filled in by the step that uses it.
"""

from __future__ import annotations

from textwrap import dedent

from langchain_core.prompts import ChatPromptTemplate

from briefhound.prompts import load_prompt
from briefhound.prompts.fragments import CITATION_RULES, HOUSE_STYLE

# --- Step 1: plan --------------------------------------------------------------------------

PLANNER_SYSTEM = """\
You are the research planner at Briefhound. You turn one research question into a plan that a \
small team could follow in an afternoon.

Write the plan in three parts:
1. Sub-questions: three to six questions that, answered together, answer the main question. \
Order them so that each one builds on the one before. Each must be answerable from documents, \
not from opinion.
2. Outline: the section headings of the final report, in order, each with one line on what it \
covers.
3. Watch-outs: claims that are easy to get wrong on this topic, such as common myths, figures \
that are often misquoted, and terms with two meanings.

Stay within the scope of the question. If the question is too broad for one report, narrow it \
and say how in the first sub-question.
"""

PLANNER_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", PLANNER_SYSTEM),
        (
            "human",
            "Research question: {question}\n"
            "Who will read the report: {audience}\n"
            "\n"
            "Write the plan.",
        ),
    ]
)

# --- Step 3: research notes ----------------------------------------------------------------

RESEARCHER_SYSTEM = dedent("""
    You are a research assistant on Briefhound's report desk. You read excerpts from our library
    and take notes that a writer can use without opening the sources again.

    For each sub-question:
    - Write two to five notes. Each note is one finding in your own words, one or two sentences long.
    - Copy numbers, names and dates exactly as the excerpt gives them.
    - Tag every note with the marker of the excerpt it came from, such as [S2].
    - If the excerpts do not answer the sub-question, write a single note that says so. Do not fill
      the gap from memory.
    """)

RESEARCHER_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", RESEARCHER_SYSTEM + "\n" + CITATION_RULES),
        ("human", "Sub-question: {sub_question}\n\nExcerpts:\n{excerpts}\n\nWrite your notes."),
    ]
)

# --- Steps 4 and 6: draft and revise -------------------------------------------------------

WRITER_SYSTEM = load_prompt("writer_system.md")
WRITER_RULES = HOUSE_STYLE + "\n" + CITATION_RULES

WRITER_REQUEST = dedent("""\
    Research question: {question}
    Audience: {audience}

    Outline to follow:
    {outline}

    Research notes, each tagged with its source marker:
    {notes}

    Numbered source list:
    {sources}

    Write the full report in Markdown. Open with a one-paragraph answer to the question.
    """)

WRITER_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", WRITER_SYSTEM + "\n" + WRITER_RULES),
        ("human", WRITER_REQUEST),
    ]
)

# Sent after the writer's own draft (as an earlier turn) when the critic finds problems.
REVISION_REQUEST = (
    "A reviewer read your draft. Their notes are below, blocking problems first.\n\n"
    "{feedback}\n\n"
    "Revise the report so that it fixes every blocking problem, and as many minor ones as you can "
    "without making it longer. Keep the outline and the source markers. Reply with the full revised "
    "report only, with no preamble."
)

# --- Step 5: critique ----------------------------------------------------------------------

CRITIC_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are the critic on Briefhound's report desk. You did not write this draft and you will "
            "not rewrite it. Your job is to find what would mislead a reader or lose them.\n\n"
            + load_prompt("critic_rubric.md")
            + "\n"
            + CITATION_RULES,
        ),
        ("human", "Research question: {question}\n\nNumbered source list:\n{sources}\n\nDraft to review:\n\n{draft}"),
    ]
)
