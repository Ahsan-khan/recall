# Case: percent_format
# Tests: %-formatting with a single value (%d), a tuple (%s %s), a dict literal (%(name)s), and
# an escaped %%.
# Expected: SPEC 5 turns each field into a placeholder whose expr is the matching argument
# expression, and "%%" into a literal "%". The arguments are parameters (never called).
from openai import OpenAI

client = OpenAI()


def promo_email(customer, percent, code):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": "You write promo emails. Never promise more than %d%% off." % percent},
            {"role": "user", "content": "Customer %s used code %s." % (customer, code)},
            {"role": "user", "content": "Hello %(name)s, your code is %(code)s." % {"name": customer, "code": code}},
        ],
    )
