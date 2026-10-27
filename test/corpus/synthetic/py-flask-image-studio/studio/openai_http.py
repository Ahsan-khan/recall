"""OpenAI over the standard library, so the worker image needs no SDK."""
import base64
import json
import urllib.error
import urllib.request

from studio import config
from studio.prompts import CAPTION_SYSTEM, IMAGE_STYLE


class OpenAIHTTPError(RuntimeError):
    """The API answered with an error status."""


def _headers() -> dict:
    return {
        "Authorization": f"Bearer {config.OPENAI_API_KEY}",
        "Content-Type": "application/json",
    }


def _send(req: urllib.request.Request, timeout: float) -> dict:
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        raise OpenAIHTTPError(f"OpenAI returned {err.code}: {detail}") from err


def generate_image(subject: str, size: str = "1024x1024") -> bytes:
    """Renders one picture in the house style and returns the PNG bytes."""
    body = json.dumps(
        {
            "model": config.IMAGE_MODEL,
            "prompt": IMAGE_STYLE + "\n\nSubject: " + subject,
            "size": size,
            "n": 1,
        }
    ).encode()
    req = urllib.request.Request(
        "https://api.openai.com/v1/images/generations",
        data=body,
        headers=_headers(),
        method="POST",
    )
    result = _send(req, timeout=180)
    return base64.b64decode(result["data"][0]["b64_json"])


def write_caption(subject: str, tone: str) -> str:
    """A one-line caption for the gallery card."""
    body = json.dumps({
        "model": config.CAPTION_MODEL,
        "temperature": 0.8,
        "messages": [
            {"role": "system", "content": CAPTION_SYSTEM},
            {"role": "user", "content": f"Picture: {subject}\nTone: {tone}\nWrite the caption."},
        ],
    }).encode("utf-8")
    req = urllib.request.Request("https://api.openai.com/v1/chat/completions", data=body, headers=_headers())
    result = _send(req, timeout=60)
    return result["choices"][0]["message"]["content"].strip()
