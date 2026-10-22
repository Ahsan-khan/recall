# Case: litellm_calls
# Tests: litellm.completion with a module-level constant as the system content, and the async
# acompletion imported by name.
# Expected: SPEC 3 lists completion and acompletion (messages). SYSTEM is a single module-level
# assignment, so it resolves to its literal (SPEC 5, names).
import litellm
from litellm import acompletion

SYSTEM = "You are a concise assistant."

response = litellm.completion(
    model="anthropic/claude-sonnet-4-5",
    messages=[
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": "Give me a synonym for quick."},
    ],
)


async def antonym_of_quick():
    return await acompletion(
        model="openai/gpt-4o",
        messages=[{"role": "user", "content": "Give me an antonym for quick."}],
    )
