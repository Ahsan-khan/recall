"""Upload a photo of a page and store its Markdown transcription."""

from fastapi import APIRouter, Form, HTTPException, UploadFile
from google.genai import types

from inkwell import db
from inkwell.config import settings
from inkwell.gemini import client
from inkwell.prompts import TRANSCRIBE_REQUEST, TRANSCRIBE_SYSTEM

router = APIRouter(prefix="/pages", tags=["pages"])

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic"}
MAX_PHOTO_BYTES = 12 * 1024 * 1024


@router.post("")
async def upload_page(photo: UploadFile, notebook_id: int = Form(...)):
    """Transcribe one photo and add it to the notebook as a new page."""
    if photo.content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=415, detail=f"Unsupported image type: {photo.content_type}")
    image_bytes = await photo.read()
    if len(image_bytes) > MAX_PHOTO_BYTES:
        raise HTTPException(status_code=413, detail="Photos must be under 12 MB.")

    response = await client.aio.models.generate_content(
        model=settings.vision_model,
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=photo.content_type),
            TRANSCRIBE_REQUEST,
        ],
        config=types.GenerateContentConfig(
            system_instruction=TRANSCRIBE_SYSTEM,
            temperature=0.1,
        ),
    )
    page_id = db.add_page(notebook_id, markdown=response.text, source_name=photo.filename)
    return {"page_id": page_id, "markdown": response.text}


@router.get("/{page_id}")
def read_page(page_id: int):
    row = db.get_page(page_id)
    if row is None:
        raise HTTPException(status_code=404, detail="No such page.")
    return dict(row)
