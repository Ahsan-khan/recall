# Harbor

The helper bot on the Driftlight Games community Discord.

| Feature | How | Model |
|---|---|---|
| `!ask <question>` | answers from the FAQ in `data/faq.json` | OpenAI |
| Moderation check on every message | ALLOW / REVIEW / REMOVE | Mistral |
| `/summarize` in a thread | a summary for moderators | Claude on Bedrock (Converse) |
| `/patchnotes` | player-facing notes from `CHANGES_FILE` | Claude on Bedrock (InvokeModel) |
| Welcome message and daily rules reminder | | Cohere |

All prompts are in `src/prompts.js`.

## Setup

Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`,
`COHERE_API_KEY`, the AWS credentials and the channel ids. Then:

```
npm install
npm start
```
