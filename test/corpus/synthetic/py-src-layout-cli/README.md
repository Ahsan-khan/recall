# briefly

A small command-line tool that turns meeting notes into a summary, a list of action items or a
follow-up email, using Claude.

```
pip install -e .
export ANTHROPIC_API_KEY=...
briefly summarize "Weekly sync. Dana: beta signups passed 1,200 ..."
briefly actions "..." --out actions.txt
briefly email "..." --to "the launch team"
briefly demo        # runs on the bundled sample notes
briefly doctor      # checks the key and lists the models you can use
```

The prompts are in `src/briefly/engine/prompts/`. Each step has one system prompt; the notes go
in the user message.

Tests: `pytest` (the Anthropic client is replaced by a fake).
