# Case: async_wrappers (adversarial)
# Tests: an async wrapper with a default, called inside asyncio.gather(); and an async with
# client.messages.stream(...) whose user text joins two awaited results.
# Expected: both wrapper calls are visible with literal arguments, so each is its own call site and
# the wrapper's own call site is dropped. first and second come from an awaited call, so each is
# dynamic.
import asyncio

from anthropic import AsyncAnthropic

client = AsyncAnthropic()


async def adv_async_ask(prompt, system="You are quick."):
    response = await client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=100,
        system=system,
        messages=[{"role": "user", "content": prompt}],
    )
    return response.content[0].text


async def adv_async_main():
    first, second = await asyncio.gather(
        adv_async_ask("Ping?"),
        adv_async_ask("Pong?", system="You are slow."),
    )
    async with client.messages.stream(
        model="claude-haiku-4-5",
        max_tokens=100,
        system="You stream.",
        messages=[{"role": "user", "content": first + second}],
    ) as stream:
        return await stream.get_final_text()


asyncio.run(adv_async_main())
