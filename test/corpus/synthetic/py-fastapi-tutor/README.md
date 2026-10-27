# Pip Tutor

A small FastAPI backend for Pip, a maths tutor for students in years 7 to 9.

- `POST /api/sessions` starts a tutoring session.
- `POST /api/explain` explains a question one step at a time.
- `POST /api/hint` streams a hint for a student's working (plain text, chunked).
- `POST /api/quiz` writes a short multiple-choice quiz (structured output).
- `GET /api/sessions/{id}/report` writes a short report for a parent.

## Running

```
pip install -e .
export OPENAI_API_KEY=...
uvicorn app.main:app --reload
```

Set `PIP_SEED_QUIZZES=1` to write the two starter quizzes on the first start.

All prompt text lives in `app/prompts.py` so the teaching team can review it in one place.
