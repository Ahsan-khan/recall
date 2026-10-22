from briefhound.models import Critique, Problem
from briefhound.workflows.report_graph import route_after_critique


def make_critique(*severities, verdict="revise"):
    problems = [
        Problem(section="Overview", issue="The cost figure has no source.", fix="Cite [S2].", severity=severity)
        for severity in severities
    ]
    return Critique(verdict=verdict, problems=problems)


def test_a_ready_draft_goes_to_the_summary():
    assert route_after_critique({"critique": make_critique(verdict="ready"), "revision": 0}) == "summarize"


def test_blocking_problems_send_the_draft_back():
    assert route_after_critique({"critique": make_critique("blocking", "minor"), "revision": 0}) == "revise"


def test_minor_problems_alone_do_not_block():
    assert route_after_critique({"critique": make_critique("minor"), "revision": 0}) == "summarize"


def test_the_revision_budget_ends_the_loop(monkeypatch):
    monkeypatch.setattr("briefhound.workflows.report_graph.settings.max_revisions", 2)

    assert route_after_critique({"critique": make_critique("blocking"), "revision": 2}) == "summarize"


def test_feedback_lists_blocking_problems_first():
    feedback = make_critique("minor", "blocking").as_markdown()

    assert feedback.splitlines()[0].startswith("- [blocking]")
