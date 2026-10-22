# Case: sdk_method_aliases (adversarial)
# Tests: SDK methods that are not called where they are named: a module-level alias of
# client.messages.create, an alias kept on self, the method handed to asyncio.to_thread() and to
# ThreadPoolExecutor.submit() with its keyword arguments, and a call whose prompt arguments all
# come from **load_request().
# Expected: SPEC 0, no AI call is skipped silently. The two aliases are called with readable
# arguments, so each call is a call site. to_thread() and submit() call the method with the
# keywords next to it; they are at least an unresolved-call issue. The ** call is a call site
# whose system and messages may both come from load_request(), so both are dynamic.
import asyncio
from concurrent.futures import ThreadPoolExecutor

from adv_request_store import load_request
from anthropic import Anthropic
from openai import OpenAI

client = Anthropic()
oai = OpenAI()
pool = ThreadPoolExecutor()

create = client.messages.create
create(
    model="claude-haiku-4-5",
    max_tokens=100,
    system="You are an alias.",
    messages=[{"role": "user", "content": "Hi through an alias."}],
)


class AdvAliasBot:
    def __init__(self):
        self._complete = oai.chat.completions.create

    def adv_alias_ask(self, question):
        return self._complete(model="gpt-4o-mini", messages=[{"role": "user", "content": question}])


async def adv_threaded(question):
    return await asyncio.to_thread(
        client.messages.create,
        model="claude-haiku-4-5",
        max_tokens=100,
        system="You run in a thread.",
        messages=[{"role": "user", "content": question}],
    )


future = pool.submit(
    oai.chat.completions.create,
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Hi from a pool."}],
)

client.messages.create(model="claude-haiku-4-5", max_tokens=100, **load_request())
