"""Pinhole Studio: the Flask application factory."""
import os

import click
from flask import Flask


def create_app() -> Flask:
    app = Flask(__name__)
    app.config["SECRET_KEY"] = os.environ.get("STUDIO_SECRET_KEY", "dev-only")

    from studio import gallery, jobs
    from studio.routes import bp

    gallery.init()
    app.register_blueprint(bp)

    @app.cli.command("style-preview")
    def style_preview() -> None:
        """Render the sample picture for the About page."""
        jobs.make_style_preview()
        click.echo("Saved media/style-preview.png")

    return app
