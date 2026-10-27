"""OpenRouter over raw HTTP, with one shared connection pool."""
import httpx

from relay.config import settings

_http = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=5.0))


async def openrouter_complete(system: str, user: str, model: str) -> str:
    resp = await _http.post(
        "https://openrouter.ai/api/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {settings.openrouter_key}",
            "HTTP-Referer": "https://relay.internal",
            "X-Title": "Relay",
        },
        json={
            "model": model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        },
    )
    resp.raise_for_status()
    return resp.json()["choices"][0]["message"]["content"]


async def close() -> None:
    await _http.aclose()
