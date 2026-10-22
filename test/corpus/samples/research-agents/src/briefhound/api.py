"""HTTP API for the Briefhound web app.

The gateway in front of this service checks the session and passes the caller's ids in the
X-User-Id and X-Workspace-Id headers.
"""

from __future__ import annotations

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException

from briefhound import __version__
from briefhound.crews.landscape import run_landscape_scan
from briefhound.features.citations import format_references
from briefhound.features.titles import suggest_titles
from briefhound.models import (
    CitationRequest,
    CitationResponse,
    LandscapeBrief,
    LandscapeRequest,
    Report,
    ReportAccepted,
    ReportRequest,
    TitleRequest,
    TitleSuggestions,
    User,
)
from briefhound.storage import get_store
from briefhound.utils import new_report_id
from briefhound.workflows.report_graph import run_report

app = FastAPI(title="Briefhound API", version=__version__)


def current_user(x_user_id: str = Header(), x_workspace_id: str = Header()) -> User:
    return User(id=x_user_id, workspace_id=x_workspace_id)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/reports", status_code=202)
def create_report(
    body: ReportRequest, background: BackgroundTasks, user: User = Depends(current_user)
) -> ReportAccepted:
    """Queues a report. The workflow runs in the background; the web app polls GET /reports/<id>."""
    report_id = new_report_id()
    report = Report(id=report_id, workspace_id=user.workspace_id, question=body.question, audience=body.audience)
    get_store().save_report(report)
    background.add_task(run_report, report_id, body.question, body.audience, user.workspace_id)
    return ReportAccepted(report_id=report_id)


@app.get("/reports/{report_id}")
def read_report(report_id: str, user: User = Depends(current_user)) -> Report:
    report = get_store().get_report(report_id)
    if report is None or report.workspace_id != user.workspace_id:
        raise HTTPException(status_code=404, detail="Report not found")
    return report


@app.post("/titles")
def title_suggestions(body: TitleRequest, user: User = Depends(current_user)) -> TitleSuggestions:
    """Five title ideas for the summary the user is editing."""
    return TitleSuggestions(titles=suggest_titles(body.summary, user.id))


@app.post("/citations/format")
def format_reference_list(body: CitationRequest) -> CitationResponse:
    """Formats a pasted reference list in the chosen citation style."""
    return CitationResponse(entries=format_references(body.references, body.style))


@app.post("/landscape")
def landscape_brief(body: LandscapeRequest) -> LandscapeBrief:
    """Runs the landscape crew. It takes one to three minutes; the web app shows progress."""
    return LandscapeBrief(topic=body.topic, markdown=run_landscape_scan(body.topic))
