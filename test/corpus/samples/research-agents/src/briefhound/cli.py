"""Command-line entry points: briefhound report | index | digest | serve."""

from __future__ import annotations

from datetime import date, timedelta

import typer

from briefhound.crews.digest.crew import run_weekly_digest
from briefhound.models import Report
from briefhound.retrieval.library import build_index
from briefhound.storage import get_store
from briefhound.utils import last_week_start, new_report_id
from briefhound.workflows.report_graph import run_report

app = typer.Typer(help="Briefhound: research reports you can check.", no_args_is_help=True)


@app.command()
def report(question: str, audience: str = "general", workspace: str = "local") -> None:
    """Runs the report workflow once and prints the finished report."""
    report_id = new_report_id()
    get_store().save_report(Report(id=report_id, workspace_id=workspace, question=question, audience=audience))
    finished = run_report(report_id, question, audience, workspace)
    typer.echo(finished.summary)
    typer.echo()
    typer.echo(finished.markdown)


@app.command()
def index() -> None:
    """Rebuilds the library index from the documents in data/library."""
    built = build_index()
    typer.echo(f"Indexed {len(built.docstore.docs)} chunks.")


@app.command()
def digest(week_of: str = typer.Option("", help="Monday of the week, YYYY-MM-DD. Defaults to last week.")) -> None:
    """Writes the weekly subscriber digest from the reports finished that week."""
    start = date.fromisoformat(week_of) if week_of else last_week_start()
    reports = get_store().finished_between(start, start + timedelta(days=7))
    if not reports:
        typer.echo(f"No reports finished in the week of {start.isoformat()}; nothing to send.")
        raise typer.Exit(code=1)
    summaries = "\n\n".join(f"## {r.question}\n{r.summary}" for r in reports)
    typer.echo(run_weekly_digest(start.isoformat(), summaries))


@app.command()
def serve(host: str = "127.0.0.1", port: int = 8080) -> None:
    """Starts the HTTP API."""
    import uvicorn

    uvicorn.run("briefhound.api:app", host=host, port=port)


if __name__ == "__main__":
    app()
