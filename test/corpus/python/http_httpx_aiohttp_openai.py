# Case: http_httpx_aiohttp_openai
# Tests: raw HTTP to api.openai.com through an httpx.Client (URL held in a module constant) and
# through an aiohttp ClientSession opened with "async with" (a responses body).
# Expected: the URL constant resolves to a literal that contains api.openai.com, so the httpx
# call is an HTTP call; its body has a messages list. The aiohttp body has instructions + input.
# Parts: instructions first, then input (a string input is a user part).
import aiohttp
import httpx

OPENAI_URL = "https://api.openai.com/v1/chat/completions"

with httpx.Client(timeout=20) as http:
    r = http.post(
        OPENAI_URL,
        json={
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": "You write SQL."},
                {"role": "user", "content": "Count the rows in the orders table."},
            ],
        },
    )


async def define_entropy():
    async with aiohttp.ClientSession() as session:
        async with session.post(
            "https://api.openai.com/v1/responses",
            json={"model": "gpt-5", "instructions": "Be brief.", "input": "Define entropy."},
        ) as resp:
            return await resp.json()
