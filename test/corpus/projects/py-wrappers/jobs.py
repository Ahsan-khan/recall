# Project: py-wrappers (jobs.py)
# Tests: the outermost callers of a wrapper chain up to 3 levels deep:
#   complete <- summarize <- summarize_ticket <- on_demand (never called)
#   complete <- tag_ticket
# Expected: each call here with literal arguments is its own call site, with the full text built
# through the chain. on_demand is never called, so its summarize_ticket(user_text) call is kept
# with user_text as a placeholder. No call site remains inside llm/ or features/.
from features.summaries import summarize
from features.tickets import summarize_ticket, tag_ticket


def nightly():
    summarize_ticket("Printer is on fire.")
    summarize("Quarterly revenue grew 4%.")
    tag_ticket("Login page is slow.")


def on_demand(user_text):
    return summarize_ticket(user_text)
