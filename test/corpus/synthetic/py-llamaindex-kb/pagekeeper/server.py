"""The HTTP API behind the handbook search box and the chat window."""

from fastapi import FastAPI
from pydantic import BaseModel

from pagekeeper.chat import chat_turn, reset_chat
from pagekeeper.feedback import FeedbackStore
from pagekeeper.query import ask_handbook

app = FastAPI(title="Pagekeeper")
feedback = FeedbackStore()


class AskBody(BaseModel):
    question: str


class ChatBody(BaseModel):
    message: str


class FeedbackBody(BaseModel):
    question: str
    answer: str
    helpful: bool


@app.post("/ask")
def post_ask(body: AskBody) -> dict:
    return ask_handbook(body.question)


@app.post("/chat")
def post_chat(body: ChatBody) -> dict:
    return {"reply": chat_turn(body.message)}


@app.post("/chat/reset")
def post_chat_reset() -> dict:
    reset_chat()
    return {"ok": True}


@app.post("/feedback")
def post_feedback(body: FeedbackBody) -> dict:
    feedback_id = feedback.create(question=body.question, answer=body.answer, helpful=body.helpful)
    return {"id": feedback_id}


@app.get("/feedback/unhelpful")
def get_unhelpful() -> list[dict]:
    return feedback.unhelpful()
