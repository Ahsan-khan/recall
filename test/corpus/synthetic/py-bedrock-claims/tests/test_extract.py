import json

from claims import extract

SAMPLE_FORM = """Policy number: HX-22910
Name of claimant: Rosa Delgado
Date of incident: 2026-08-14
What happened: A pipe burst under the kitchen sink and flooded the floor.
Estimated cost of repairs: 4,250.00 USD"""


class StubBedrock:
    """Stands in for the bedrock-runtime client: records requests and returns a canned answer."""

    def __init__(self, answer: dict):
        self.answer = answer
        self.requests = []

    def converse(self, **kwargs):
        self.requests.append(kwargs)
        return {"output": {"message": {"content": [{"text": json.dumps(self.answer)}]}}}


def test_extract_fields_keeps_only_known_fields(monkeypatch):
    stub = StubBedrock({"policy_number": "HX-22910", "incident_type": "water_damage", "color": "blue"})
    monkeypatch.setattr(extract, "bedrock", stub)

    fields = extract.extract_fields(SAMPLE_FORM)

    assert fields["policy_number"] == "HX-22910"
    assert fields["claimant_name"] is None
    assert "color" not in fields
    assert stub.requests[0]["system"][0]["text"].startswith("You read insurance claim forms")
