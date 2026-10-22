# Project: py-src-layout (src/acme_bot/prompts/user.py) - a simple helper: one return expression,
# no branches, so a call to it is evaluated with its argument substituted (SPEC 5).
def build_question(order_id):
    return "Where is order " + order_id + "?"
