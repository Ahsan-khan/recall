# Launchpad

Launchpad drafts a product launch with a three-agent CrewAI team:

1. a **market researcher** maps competitors, prices and buyer complaints;
2. a **positioning strategist** decides how to describe the product;
3. a **launch copywriter** writes the blog post, the email and the social posts.

The marketing team posts a topic, an audience and a launch date to `POST /launches` and gets the copy back. Every run is saved in SQLite.

## Running it

```sh
pip install -e .
export OPENAI_API_KEY=...
flask --app launchpad.api run
```

Agents are in `launchpad/agents.py`, tasks in `launchpad/tasks.py`. CrewAI fills in `{topic}`, `{audience}` and `{launch_date}` when the crew is kicked off.
