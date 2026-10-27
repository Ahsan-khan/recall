"""Claude over plain HTTP: checks each picture request before it costs an image render."""
import json

import requests

from studio import config
from studio.prompts import REVIEW_SYSTEM


def review_request(subject: str) -> dict:
    """Returns {"ok": bool, "reason": str, "clearer": str}."""
    payload = {
        "model": config.REVIEW_MODEL,
        "max_tokens": 300,
        "system": REVIEW_SYSTEM,
        "messages": [
            {"role": "user", "content": f"Picture request:\n{subject}"},
        ],
    }
    resp = requests.post(
        "https://api.anthropic.com/v1/messages",
        json=payload,
        headers={
            "x-api-key": config.ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        timeout=60,
    )
    resp.raise_for_status()
    text = "".join(block["text"] for block in resp.json()["content"] if block["type"] == "text")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return {"ok": True, "reason": "unreadable review", "clearer": subject}
