"""Slack entry point (Socket Mode): python -m bot.app"""
import asyncio
import logging

from slack_bolt.adapter.socket_mode.async_handler import AsyncSocketModeHandler
from slack_bolt.async_app import AsyncApp

from bot.agent import answer_question
from bot.config import settings
from bot.summarize import polish_announcement, summarize_channel
from bot.triage import triage_report

logging.basicConfig(level=logging.INFO)
app = AsyncApp(token=settings.slack_bot_token)


@app.command("/tldr")
async def handle_tldr(ack, command, client, respond):
    await ack()
    summary = await summarize_channel(client, command["channel_id"], command["channel_name"], command["user_name"])
    await respond(text=summary, response_type="ephemeral")


@app.command("/polish")
async def handle_polish(ack, command, respond):
    await ack()
    if not command.get("text"):
        await respond(text="Usage: /polish <your announcement>", response_type="ephemeral")
        return
    edited = await polish_announcement(command["text"], command["user_name"])
    await respond(text=edited, response_type="ephemeral")


@app.event("message")
async def handle_bug_report(event, client):
    if event.get("channel") != settings.bugs_channel_id or event.get("subtype") or event.get("thread_ts"):
        return
    verdict = await triage_report(event["user"], event["channel"], event["text"])
    await client.chat_postMessage(channel=event["channel"], thread_ts=event["ts"], text=verdict)


@app.event("app_mention")
async def handle_mention(event, client):
    placeholder = await client.chat_postMessage(channel=event["channel"], thread_ts=event["ts"], text="Looking that up...")
    answer = await answer_question(event["text"], event["user"])
    await client.chat_update(channel=event["channel"], ts=placeholder["ts"], text=answer)


async def main() -> None:
    await AsyncSocketModeHandler(app, settings.slack_app_token).start_async()


if __name__ == "__main__":
    asyncio.run(main())
