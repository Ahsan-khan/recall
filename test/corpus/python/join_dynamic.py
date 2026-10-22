# Case: join_dynamic
# Tests: str.join over values that are not list literals: a list comprehension, a generator
# expression and a parameter; plus a join over a list literal for contrast.
# Expected: SPEC 5: a join over a non-literal list is dynamic (the number of items is unknown), with
# the whole join call as expr; a comprehension is dynamic too. The list-literal join is read item by
# item with its separator. "tags" is a parameter, but the join over it is still dynamic.
from anthropic import Anthropic

client = Anthropic()


def checklist_prompt(rules, tags):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=400,
        system="\n".join([f"- {rule}" for rule in rules]),
        messages=[
            {"role": "user", "content": ", ".join(tag.upper() for tag in tags)},
            {"role": "user", "content": " / ".join(tags)},
            {"role": "user", "content": " / ".join(["alpha", "beta"])},
        ],
    )
