"""Ollama on this machine, through its REST API."""
import aiohttp

from relay.config import settings

OLLAMA_CHAT_URL = "http://localhost:11434/api/chat"


async def ollama_chat(system: str, user: str) -> str:
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=120)) as session:
        async with session.post(
            OLLAMA_CHAT_URL,
            json={
                "model": settings.ollama_model,
                "stream": False,
                "options": {"temperature": 0},
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
            },
        ) as resp:
            resp.raise_for_status()
            data = await resp.json()
    return data["message"]["content"].strip()
