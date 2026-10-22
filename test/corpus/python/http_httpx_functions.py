# Case: http_httpx_functions
# Tests: raw HTTP with the module function httpx.post(...) and with an httpx.AsyncClient opened by
# "async with", both posting JSON to api.anthropic.com.
# Expected: SPEC 3 (raw HTTP: httpx, including clients): both posts are HTTP calls with a json= body,
# so system and messages are read from it (slots body.system, body.messages[i].content). The
# headers are not prompt text; "question" is a placeholder (ask_async is never called).
import httpx

HEADERS = {"x-api-key": "set-me", "anthropic-version": "2023-06-01"}

reply = httpx.post(
    "https://api.anthropic.com/v1/messages",
    headers=HEADERS,
    json={
        "model": "claude-haiku-4-5",
        "max_tokens": 100,
        "system": "You answer in one word.",
        "messages": [{"role": "user", "content": "Colour of the sky?"}],
    },
)


async def ask_async(question):
    async with httpx.AsyncClient() as http_client:
        response = await http_client.post(
            "https://api.anthropic.com/v1/messages",
            headers=HEADERS,
            json={
                "model": "claude-haiku-4-5",
                "max_tokens": 100,
                "messages": [{"role": "user", "content": question}],
            },
        )
        return response.json()
