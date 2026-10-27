"""Request and response models."""
from typing import Literal

from pydantic import BaseModel, Field

YearGroup = Literal["Year 7", "Year 8", "Year 9"]


class ExplainIn(BaseModel):
    session_id: int
    question: str = Field(min_length=3, max_length=2000)
    year_group: YearGroup


class HintIn(BaseModel):
    problem: str = Field(min_length=3, max_length=2000)
    attempt: str = Field(max_length=4000)


class QuizIn(BaseModel):
    session_id: int
    topic: str = Field(min_length=3, max_length=120)
    year_group: YearGroup


class QuizQuestion(BaseModel):
    prompt: str
    choices: list[str]
    answer_index: int


class Quiz(BaseModel):
    title: str
    questions: list[QuizQuestion]


class QuizOut(BaseModel):
    session_id: int
    quiz: Quiz
