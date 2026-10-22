"""Posting to Slack through incoming webhooks (the on-call channel and #support-leads)."""

import logging

import httpx

logger = logging.getLogger(__name__)


async def post_to_slack(webhook_url: str, text: str) -> None:
    """Post a message. Failures are logged, not raised: a missed notification must not break a workflow."""
    if not webhook_url:
        logger.info("No Slack webhook configured, so this message was not posted:\n%s", text)
        return
    try:
        async with httpx.AsyncClient(timeout=10.0) as http:
            response = await http.post(webhook_url, json={"text": text})
        response.raise_for_status()
    except httpx.HTTPError:
        logger.exception("Posting to Slack failed")
