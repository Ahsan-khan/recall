"""The FastAPI app."""

from fastapi import FastAPI

from docsqa import __version__
from docsqa.routes import router

app = FastAPI(title="Docsmith", version=__version__)
app.include_router(router)


@app.get("/health")
def health() -> dict:
    return {"ok": True, "version": __version__}
