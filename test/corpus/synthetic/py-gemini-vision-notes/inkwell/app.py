"""The FastAPI app: notes routes, tag suggestions, quiz mode and the health check."""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from inkwell import db, pages
from inkwell.quiz import start_daily_quiz
from inkwell.tags import check_tagger, suggest_tags

app = FastAPI(title="Inkwell")
app.include_router(pages.router)

# Open quiz chats, by browser session id. Lost on restart, which is fine for a quiz.
QUIZZES: dict[str, object] = {}


class NoteIn(BaseModel):
    notebook_id: int
    title: str
    markdown: str


class TagRequest(BaseModel):
    page_id: int
    markdown: str


@app.post("/notes")
def create_note(note: NoteIn):
    if not note.markdown.strip():
        raise HTTPException(status_code=422, detail="A note needs some text.")
    note_id = db.create_note(note.notebook_id, note.title, note.markdown)
    return {"id": note_id}


@app.post("/notes/tags")
def tag_suggestions(payload: TagRequest):
    tags = suggest_tags(payload.markdown)
    db.save_tags(payload.page_id, tags)
    return {"tags": tags}


@app.post("/quiz/{session_id}")
def start_quiz(session_id: str):
    chat, question = start_daily_quiz()
    QUIZZES[session_id] = chat
    return {"question": question}


@app.get("/health")
def health():
    return {"ok": True, "tagger": check_tagger()}
