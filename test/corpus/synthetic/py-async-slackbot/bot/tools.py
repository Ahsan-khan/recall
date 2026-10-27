"""Tools the help agent can call, and their local implementations (no AI here)."""
import json
from datetime import date, timedelta

ONCALL_ROTA = ["Priya", "Tomasz", "Ama", "Leo"]
RELEASES = {"4.12": "2026-11-04", "4.13": "2026-11-18", "4.14": "2026-12-02"}
RUNBOOKS = {
    "payments-down": "Check the provider status page, then fail over with `make payments-failover`.",
    "sync-lag": "Restart the sync workers one at a time and watch the queue depth dashboard.",
}

TOOLS = [
    {
        "name": "who_is_on_call",
        "description": "The engineer on call for a given date (YYYY-MM-DD). Defaults to today.",
        "input_schema": {"type": "object", "properties": {"day": {"type": "string"}}},
    },
    {
        "name": "release_date",
        "description": "The planned release date of an app version such as 4.13.",
        "input_schema": {"type": "object", "properties": {"version": {"type": "string"}}, "required": ["version"]},
    },
    {
        "name": "find_runbook",
        "description": "The runbook steps for an incident type such as payments-down or sync-lag.",
        "input_schema": {"type": "object", "properties": {"incident": {"type": "string"}}, "required": ["incident"]},
    },
]


def who_is_on_call(day: str | None = None) -> str:
    when = date.fromisoformat(day) if day else date.today()
    week = (when - timedelta(days=when.weekday())).isocalendar().week
    return ONCALL_ROTA[week % len(ONCALL_ROTA)]


def run_tool(name: str, args: dict) -> str:
    if name == "who_is_on_call":
        return who_is_on_call(args.get("day"))
    if name == "release_date":
        return RELEASES.get(args["version"], "unknown version")
    if name == "find_runbook":
        return RUNBOOKS.get(args["incident"], "no runbook found")
    return json.dumps({"error": f"unknown tool {name}"})
