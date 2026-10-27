"""HTTP routes. Each handler checks its input, calls the tutor and records the turn."""
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.db import store
from app.schemas import ExplainIn, HintIn, QuizIn, QuizOut
from app.tutor import explain_step, make_quiz, parent_report, stream_hint

router = APIRouter(prefix="/api")


@router.post("/sessions")
def create_session(student_name: str, year_group: str) -> dict:
    session_id = store.create(student_name=student_name, year_group=year_group)
    return {"session_id": session_id}


@router.post("/explain")
def post_explain(body: ExplainIn) -> dict:
    if not store.exists(body.session_id):
        raise HTTPException(status_code=404, detail="No such session.")
    answer = explain_step(body.question, body.year_group)
    store.add_message(body.session_id, "student", body.question)
    store.add_message(body.session_id, "pip", answer)
    return {"answer": answer}


@router.post("/hint")
def post_hint(body: HintIn) -> StreamingResponse:
    return StreamingResponse(stream_hint(body.problem, body.attempt), media_type="text/plain")


@router.post("/quiz", response_model=QuizOut)
def post_quiz(body: QuizIn) -> QuizOut:
    quiz = make_quiz(body.topic, body.year_group)
    store.save_quiz(body.session_id, quiz.model_dump_json())
    return QuizOut(session_id=body.session_id, quiz=quiz)


@router.get("/sessions/{session_id}/report")
def get_report(session_id: int) -> dict:
    if not store.exists(session_id):
        raise HTTPException(status_code=404, detail="No such session.")
    return {"report": parent_report(session_id)}
