# Fernbot

The Fernway team's Slack bot, built on Slack Bolt (async) and Claude.

- `/tldr` summarises the recent conversation in a channel.
- `/polish <text>` tidies up an announcement before you post it.
- Messages in `#bugs` get a severity and an area within seconds (streamed).
- Mention `@fernbot` with a question about the on-call rota, the release calendar or a runbook; it looks things up with tools before it answers.

## Running

```
pip install -r requirements.txt
export SLACK_BOT_TOKEN=... SLACK_APP_TOKEN=... ANTHROPIC_API_KEY=...
python -m bot.app
```
