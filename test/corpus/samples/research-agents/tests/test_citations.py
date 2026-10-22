from pydantic_ai.models.test import TestModel

from briefhound.features.citations import citation_agent, format_references


def test_format_references_returns_entries():
    with citation_agent.override(model=TestModel()):
        entries = format_references(
            "Okafor A, Lindqvist M. Second-life batteries for grid storage. Joule 2023;7(4):812-30.",
            "apa",
        )

    assert isinstance(entries, list)
    assert all(entry.text for entry in entries)
