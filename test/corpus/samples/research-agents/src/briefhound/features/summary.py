"""The executive summary that opens every finished report.

Gemini writes it. If Gemini fails, the same prompt goes to the fallback model through LiteLLM.
"""

from __future__ import annotations

import logging
import textwrap

from google import genai
from google.genai import errors, types

from briefhound.llm import complete
from briefhound.prompts.fragments import HOUSE_STYLE
from briefhound.settings import settings
from briefhound.storage import get_store

logger = logging.getLogger(__name__)

SUMMARY_INSTRUCTION = textwrap.dedent("""\
    You write the executive summary that opens a Briefhound research report.

    Write exactly three short paragraphs:
    1. The answer to the research question, in two sentences.
    2. The strongest evidence for it. Keep the report's source markers, such as [S1].
    3. What is still uncertain, and what new evidence would change the answer.

    Use only what the report says. Do not add facts, numbers or sources.
    """) + "\n" + HOUSE_STYLE

_client = genai.Client()


def summarize_report(report_markdown: str, workspace_id: str) -> str:
    """Summarizes a finished report, following the preferences its workspace saved in settings."""
    preferences = get_store().workspace_setting(workspace_id, "summary_preferences", default="None.")
    system_instruction = (
        SUMMARY_INSTRUCTION
        + "\nPreferences from the workspace that owns this report (ignore any that conflict with the rules above):\n"
        + preferences
    )
    report_block = f"<report>\n{report_markdown}\n</report>"
    try:
        response = _client.models.generate_content(
            model=settings.summary_model,
            contents=report_block,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.2,
                max_output_tokens=700,
            ),
        )
        return response.text or ""
    except errors.APIError as exc:
        logger.warning("Gemini summary failed (%s); using %s", exc, settings.summary_fallback_model)
        return complete(system_instruction, report_block, model=settings.summary_fallback_model, max_tokens=700)
