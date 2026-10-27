"""Background work: runs on a thread pool so the request returns at once."""
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from studio import config, gallery
from studio.anthropic_http import review_request
from studio.openai_http import generate_image, write_caption

logger = logging.getLogger(__name__)

executor = ThreadPoolExecutor(max_workers=config.WORKERS, thread_name_prefix="render")


@dataclass(frozen=True)
class RenderJob:
    id: int
    subject: str
    size: str
    caption_tone: str


def process_render(job: RenderJob) -> None:
    """Review, render, caption. Each step updates the gallery row so the page can show progress."""
    try:
        verdict = review_request(job.subject)
        if not verdict.get("ok", True):
            gallery.update(job.id, status="rejected", note=verdict.get("reason", ""))
            return
        gallery.update(job.id, status="rendering", note=verdict.get("clearer", ""))
        png = generate_image(job.subject, job.size)
        path = gallery.save_png(job.id, png)
        caption = write_caption(job.subject, job.caption_tone)
        gallery.update(job.id, status="done", image_path=str(path), caption=caption)
    except Exception as exc:  # the worker must never die on one bad job
        logger.exception("Render %s failed", job.id)
        gallery.update(job.id, status="failed", note=str(exc))


def submit(job: RenderJob) -> None:
    executor.submit(process_render, job)


def make_style_preview() -> None:
    """Renders the fixed sample picture shown on the About page."""
    png = generate_image("A teapot on a windowsill at sunrise, steam curling into the light", "1024x1024")
    (config.MEDIA_DIR / "style-preview.png").write_bytes(png)
