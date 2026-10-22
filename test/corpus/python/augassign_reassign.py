# Case: augassign_reassign
# Tests: straight-line += of literals (allowed), a local name assigned twice (reassigned), and a
# += inside an if (conditional).
# Expected: SPEC 5: straight-line += with literals in the same block is followed, so "system" is
# the three literals joined. "note" is assigned in two places and "extra" is changed under an if,
# so both are dynamic, with the name as expr. The diet parameter is a placeholder.
from anthropic import Anthropic

client = Anthropic()


def plan_meal(diet, strict):
    system = "You are a nutritionist."
    system += " Suggest one dinner."
    system += " List the ingredients."

    note = "Use metric units."
    note = "Use imperial units."

    extra = "Keep it cheap."
    if strict:
        extra += " No exceptions."

    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=700,
        system=system,
        messages=[{"role": "user", "content": "Diet: " + diet + ". " + note + " " + extra}],
    )
