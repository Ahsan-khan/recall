"""The HTTP API the marketing team's dashboard calls."""

from flask import Flask, jsonify, request

from launchpad.crew import run_launch
from launchpad.store import LaunchStore

app = Flask(__name__)
store = LaunchStore()

REQUIRED = ("topic", "audience", "launch_date")


@app.post("/launches")
def create_launch():
    data = request.get_json(force=True) or {}
    missing = [key for key in REQUIRED if not data.get(key)]
    if missing:
        return jsonify({"error": f"Missing: {', '.join(missing)}"}), 400
    copy = run_launch(data["topic"], data["audience"], data["launch_date"])
    launch_id = store.create(data["topic"], data["audience"], data["launch_date"], copy)
    return jsonify({"id": launch_id, "copy": copy}), 201


@app.get("/launches")
def list_launches():
    return jsonify(store.recent())
