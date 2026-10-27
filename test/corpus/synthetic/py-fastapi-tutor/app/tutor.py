"""Everything Pip asks the model. Routes call these functions; nothing here touches HTTP."""
from collections.abc import Iterator

from app.clients import openai_client
from app.config import settings
from app.db import store
from app.prompts import HINT_SYSTEM, QUIZ_SYSTEM, REPORT_SYSTEM, TUTOR_SYSTEM
from app.schemas import Quiz


def explain_step(question: str, year_group: str) -> str:
    """One tutoring turn: the first step of the explanation, then a question back to the student."""
    completion = openai_client.chat.completions.create(
        model=settings.tutor_model,
        temperature=0.3,
        messages=[
            {"role": "system", "content": TUTOR_SYSTEM},
            {"role": "user", "content": f"I'm in {year_group}. Here is my question:\n{question}"},
        ],
    )
    return completion.choices[0].message.content or ""


def stream_hint(problem: str, attempt: str) -> Iterator[str]:
    """Yields the hint as it is written, so the app can show it word by word."""
    stream = openai_client.chat.completions.create(
        model=settings.tutor_model,
        stream=True,
        messages=[
            {"role": "system", "content": HINT_SYSTEM},
            {"role": "user", "content": f"Problem:\n{problem}\n\nMy working so far:\n{attempt}"},
        ],
    )
    for chunk in stream:
        if chunk.choices and chunk.choices[0].delta.content:
            yield chunk.choices[0].delta.content


def make_quiz(topic: str, year_group: str) -> Quiz:
    """A five-question quiz, parsed straight into the Quiz model."""
    completion = openai_client.beta.chat.completions.parse(
        model=settings.quiz_model,
        response_format=Quiz,
        messages=[
            {"role": "system", "content": QUIZ_SYSTEM},
            {"role": "user", "content": f"Topic: {topic}\nYear group: {year_group}\nWrite the quiz."},
        ],
    )
    quiz = completion.choices[0].message.parsed
    if quiz is None:
        raise ValueError("The model did not return a quiz.")
    return quiz


def parent_report(session_id: int) -> str:
    """A short note for a parent, written from the session's chat log."""
    student = store.student_for(session_id)
    transcript = store.transcript(session_id)
    completion = openai_client.chat.completions.create(
        model=settings.report_model,
        messages=[
            {"role": "system", "content": REPORT_SYSTEM},
            {
                "role": "user",
                "content": f"Student: {student.first_name} ({student.year_group})\n\nSession log:\n{transcript}",
            },
        ],
    )
    return completion.choices[0].message.content or ""
