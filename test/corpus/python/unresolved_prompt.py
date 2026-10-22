# Case: unresolved_prompt
# Tests: a recognised AI call whose prompt cannot be read at all: system from an unknown
# function and messages from another unknown function.
# Expected: the call is still listed (SPEC 0: never silently skip). The system part is one
# dynamic segment; the messages list is not a literal, so it is one dynamic part (SPEC 5).
# Corpus convention: that part keeps the catalog role "*" and the slot "messages". There is no
# readable text at all, so the status is unresolved.
from anthropic import Anthropic
from app_settings_store import get_system_prompt, load_history

client = Anthropic()


def continue_saved_chat(user_id):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1000,
        system=get_system_prompt(),
        messages=load_history(user_id),
    )
