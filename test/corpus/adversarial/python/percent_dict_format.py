# Case: percent_dict_format (adversarial)
# Tests: %-formatting with a dict: a dict literal, a module template applied to a local dict
# variable, a key used twice, flags and widths (%-12s, %5.1f, %r), "%%" right before "(name)s",
# and "%" applied to an implicit concatenation.
# Expected: SPEC 5: each field becomes a placeholder whose expr is the matching argument (the dict
# value), "%%" becomes "%". In "%%(name)s" the "%%" is the escape, so "(name)s" is plain text.
# The % applies to the whole implicitly joined string.
from openai import OpenAI

client = OpenAI()

ORDER_TEMPLATE = "Dear %(name)s, order %(order)s ships %(when)s. Discount: 10%%."


def adv_notify(customer, order_id, eta, lang, score):
    values = {"name": customer, "order": order_id, "when": eta}
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": "Reply in %(lang)s. Use %(lang)s only." % {"lang": lang}},
            {"role": "user", "content": ORDER_TEMPLATE % values},
            {"role": "user", "content": "%-12s|%5.1f%%|%r" % (customer, score, order_id)},
            {"role": "user", "content": "Rate: 100%% (literally %%(name)s) for %(name)s." % {"name": customer}},
            {"role": "user", "content": ("%s and " "%s.") % (customer, eta)},
        ],
    )
