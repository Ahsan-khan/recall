# Case: openai_responses_stream_parse
# Tests: responses.stream and responses.parse on an async client (AsyncOpenAI).
# Expected: SPEC 3 lists .stream and .parse as the same responses API (instructions, input),
# and async clients use the same method chain. Both calls are read from literals.
from openai import AsyncOpenAI
from pydantic import BaseModel

client = AsyncOpenAI()


class Verdict(BaseModel):
    spam: bool


async def stream_story():
    async with client.responses.stream(
        model="gpt-5",
        instructions="You tell bedtime stories.",
        input="A story about a sleepy owl.",
    ) as stream:
        async for event in stream:
            print(event)


async def check_spam():
    return await client.responses.parse(
        model="gpt-5",
        instructions="Decide whether the message is spam.",
        input="WIN A FREE CRUISE NOW!!!",
        text_format=Verdict,
    )
