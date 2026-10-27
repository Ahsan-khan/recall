"""HTTP routes for the docs assistant."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from docsqa.chains import answer_question, explain_term
from docsqa.grader import grade_answer
from docsqa.history import ChatLog

router = APIRouter()
chat_log = ChatLog()


class AskRequest(BaseModel):
    session_id: str
    question: str


class GradeRequest(BaseModel):
    question: str
    answer: str


@router.post("/ask")
def post_ask(body: AskRequest) -> dict:
    if not body.question.strip():
        raise HTTPException(status_code=400, detail="Ask a question first.")
    history = chat_log.history_text(body.session_id)
    result = answer_question(body.question, history)
    chat_log.create(session_id=body.session_id, role="user", content=body.question)
    chat_log.create(session_id=body.session_id, role="assistant", content=result["answer"])
    return result


@router.post("/grade")
def post_grade(body: GradeRequest) -> dict:
    verdict, reason = grade_answer(body.question, body.answer)
    return {"verdict": verdict, "reason": reason}


@router.get("/glossary/{term}")
def get_glossary(term: str) -> dict:
    return {"term": term, "entry": explain_term(term)}


@router.get("/sessions/{session_id}/messages")
def list_messages(session_id: str) -> list[dict]:
    return chat_log.messages(session_id)
