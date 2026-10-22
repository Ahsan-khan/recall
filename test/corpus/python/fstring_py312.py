# Case: fstring_py312
# Tests: Python 3.12 (PEP 701) f-strings: the same quote nested inside a replacement field, a
# nested f-string, a nested format-spec field, and a call with a string argument, inside a
# triple-quoted multi-line f-string.
# Expected: each {...} is one placeholder whose expr is the text between its braces, exactly as
# written (nested quotes and inner braces kept). The literal chunks between them, including the
# real newlines of the triple-quoted string, are text.
from openai import OpenAI

client = OpenAI()


def build_ticket_reply(ticket, user, width):
    return client.responses.create(
        model="gpt-5",
        instructions=f"Reply to {user["name"]} about ticket {ticket['id']}.",
        input=f"""Title: {ticket["title"]:{width}}
Tags: {", ".join(ticket["tags"])}
Note: {f"{user["tier"]} customer"}""",
    )
