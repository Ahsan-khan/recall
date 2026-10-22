# Case: anthropic_async_stream
# Tests: an async client (AsyncAnthropic) and the .stream() variant used as an async
# context manager.
# Expected: messages.stream takes the same system/messages as messages.create (SPEC 3), so it
# is the same API. The call starts at "client" on the "async with" line. Both texts are literals.
import asyncio

from anthropic import AsyncAnthropic

client = AsyncAnthropic()


async def narrate_final_goal():
    async with client.messages.stream(
        model="claude-sonnet-4-5",
        max_tokens=512,
        system="You narrate sports games.",
        messages=[{"role": "user", "content": "Describe the final goal."}],
    ) as stream:
        async for text in stream.text_stream:
            print(text, end="")


asyncio.run(narrate_final_goal())
