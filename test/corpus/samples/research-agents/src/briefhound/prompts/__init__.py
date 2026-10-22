"""Prompt text for the AI steps.

Short prompts are Python constants in the modules of this package. Long prompts that editors
change often live in .md files in this folder and are read with load_prompt().
"""

from __future__ import annotations

from pathlib import Path

PROMPT_DIR = Path(__file__).parent


def load_prompt(name: str) -> str:
    """The text of a prompt file in this folder, exactly as written."""
    return (PROMPT_DIR / name).read_text(encoding="utf-8")
