"""Pages and form handlers."""
from flask import Blueprint, abort, flash, redirect, render_template, request, url_for

from studio import config, gallery, jobs

bp = Blueprint("studio", __name__)


@bp.get("/")
def index():
    return render_template("index.html", renders=gallery.recent(), sizes=config.ALLOWED_SIZES, tones=config.CAPTION_TONES)


@bp.post("/renders")
def create_render():
    subject = request.form.get("subject", "").strip()
    size = request.form.get("size", "1024x1024")
    tone = request.form.get("tone", "plain")
    if not subject or len(subject) > 400:
        flash("Describe the picture in up to 400 characters.")
        return redirect(url_for("studio.index"))
    if size not in config.ALLOWED_SIZES or tone not in config.CAPTION_TONES:
        abort(400)
    render_id = gallery.create(subject, size, tone)
    jobs.submit(jobs.RenderJob(id=render_id, subject=subject, size=size, caption_tone=tone))
    flash("Your picture is in the queue. It usually takes under a minute.")
    return redirect(url_for("studio.index"))
