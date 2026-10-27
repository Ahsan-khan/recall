"""Checks an answer with a second model before the docs team adds it to the FAQ."""

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage

from docsqa.config import settings
from .prompts.review import GRADER_SYSTEM

grader = ChatAnthropic(model=settings.grader_model, temperature=0, max_tokens=200)

VERDICTS = ("PASS", "FIX", "BLOCK")


def grade_answer(question: str, answer: str) -> tuple[str, str]:
    """Returns (verdict, reason) for one answer. Anything unexpected counts as BLOCK."""
    result = grader.invoke(
        [
            SystemMessage(content=GRADER_SYSTEM),
            HumanMessage(
                content=f"Developer question:\n{question}\n\nDocsmith's answer:\n{answer}\n\nGive your verdict now."
            ),
        ]
    )
    lines = str(result.content).strip().splitlines()
    verdict = lines[0].strip().upper() if lines else "BLOCK"
    if verdict not in VERDICTS:
        verdict = "BLOCK"
    reason = lines[1].strip() if len(lines) > 1 else ""
    return verdict, reason
