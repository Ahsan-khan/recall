"""Starter quizzes, so a new install has something to show before any student signs up."""
from app.db import store
from app.tutor import make_quiz


def seed_starter_quizzes() -> None:
    if store.has_starter_quizzes():
        return
    starters = [
        make_quiz("adding and simplifying fractions", "Year 7"),
        make_quiz("ratio and proportion", "Year 8"),
    ]
    for quiz in starters:
        store.save_quiz(None, quiz.model_dump_json(), starter=True)
