# Project: py-wrappers (features/summaries.py)
# Tests: a level-1 wrapper: summarize(text) calls complete() with a module constant and
# "Summarise this:\n" + text.
from llm.client import complete

SUMMARY_SYSTEM = "You summarise documents for busy managers."


def summarize(text):
    return complete(SUMMARY_SYSTEM, "Summarise this:\n" + text)
