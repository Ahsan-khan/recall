# Inkwell

Snap a photo of a notebook page or a whiteboard. Inkwell turns it into Markdown, suggests tags,
sends you a weekly digest and quizzes you on what you wrote.

## Run it

```
pip install -e .
export GEMINI_API_KEY=...
uvicorn inkwell.app:app --reload
```

The weekly digest runs from cron: `python -c "from inkwell.digest import send_weekly_digest; send_weekly_digest()"`.

## Layout

- `inkwell/app.py`: the FastAPI app and the notes routes.
- `inkwell/pages.py`: photo upload and transcription.
- `inkwell/digest.py`: the Sunday digest, posted to Slack.
- `inkwell/quiz.py`: quiz mode.
- `inkwell/tags.py`: tag suggestions (still on the older `google-generativeai` SDK).
- `inkwell/prompts.py`: every prompt Inkwell sends.
