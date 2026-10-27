"""The briefly command line."""

from pathlib import Path

import click

from . import __version__
from .engine.pipeline import available_models, run_step
from .samples import SAMPLE_NOTES


def _emit(text: str, out: str | None) -> None:
    if out:
        Path(out).write_text(text + "\n", encoding="utf-8")
        click.echo(f"Saved to {out}")
    else:
        click.echo(text)


@click.group()
@click.version_option(__version__, prog_name="briefly")
def cli():
    """Summaries, action items and follow-up emails from your meeting notes."""


@cli.command()
@click.argument("notes")
@click.option("--out", type=click.Path(dir_okay=False), help="Write the result to a file.")
def summarize(notes, out):
    """Summarize NOTES (paste them in quotes)."""
    _emit(run_step("summarize", notes), out)


@cli.command()
@click.argument("notes")
@click.option("--out", type=click.Path(dir_okay=False), help="Write the result to a file.")
def actions(notes, out):
    """List the action items in NOTES."""
    _emit(run_step("actions", notes), out)


@cli.command()
@click.argument("notes")
@click.option("--to", "recipients", default="everyone who attended", show_default=True)
def email(notes, recipients):
    """Draft the follow-up email for NOTES."""
    click.echo(run_step("email", f"Send it to {recipients}.\n\n{notes}"))


@cli.command()
def demo():
    """Run the summary and the action items on the bundled sample notes."""
    click.echo(run_step("summarize", SAMPLE_NOTES))
    click.echo()
    click.echo(run_step("actions", SAMPLE_NOTES))


@cli.command()
def doctor():
    """Check the API key with a tiny request, then list the models it can use."""
    click.echo(run_step("summarize", "Ana booked the room for Thursday. Ben will bring the projector."))
    for model_id in available_models():
        click.echo(model_id)


def main():
    cli()
