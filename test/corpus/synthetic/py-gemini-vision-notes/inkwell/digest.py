"""The Sunday digest: summarize the week's pages and post the result to Slack."""

import logging

from google.genai import types
from slack_sdk import WebClient

from inkwell import db
from inkwell.config import settings
from inkwell.gemini import client
from inkwell.prompts import DIGEST_REQUEST, DIGEST_SYSTEM

log = logging.getLogger(__name__)


class SlackNotifier:
    """Posts plain messages to one Slack workspace."""

    def __init__(self, token: str):
        self._web = WebClient(token=token) if token else None

    def send_message(self, channel: str, text: str) -> None:
        if self._web is None:
            log.info("Slack is not configured; skipping a message to %s", channel)
            return
        self._web.chat_postMessage(channel=channel, text=text, unfurl_links=False)


slack = SlackNotifier(settings.slack_token)


def build_weekly_digest() -> str:
    """Ask Gemini for a digest of the last seven days of pages."""
    pages_markdown = db.export_markdown(days=7)
    if not pages_markdown:
        return "No notes this week."
    response = client.models.generate_content(
        model=settings.text_model,
        contents=DIGEST_REQUEST + pages_markdown,
        config=types.GenerateContentConfig(
            system_instruction=DIGEST_SYSTEM,
            max_output_tokens=1200,
        ),
    )
    return response.text


def send_weekly_digest() -> None:
    """Run from cron every Sunday at 18:00."""
    digest = build_weekly_digest()
    slack.send_message(settings.digest_channel, f"*Your week in notes*\n\n{digest}")
    log.info("Weekly digest sent (%d characters)", len(digest))
