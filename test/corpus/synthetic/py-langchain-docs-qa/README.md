# Docsmith

Docsmith answers developer questions about the Parcelo shipping API, using only the Parcelo docs.

- `POST /ask` answers a question. Follow-up questions are first rewritten into standalone questions.
- `POST /grade` lets the docs team check an answer with a second model before it goes into the FAQ.
- `GET /glossary/{term}` writes a short glossary entry for a term.

## How it works

1. The docs are split into sections and stored in Chroma (`docsqa/store.py`).
2. A LangChain chain (`docsqa/chains.py`) retrieves four sections and answers with GPT.
3. A Claude grader (`docsqa/grader.py`) checks answers on request.

All prompt text lives in `docsqa/prompts/`.

## Running it

```sh
pip install -e .
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=...
uvicorn docsqa.app:app --reload
```
