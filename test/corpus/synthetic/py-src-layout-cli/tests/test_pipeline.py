from types import SimpleNamespace

from briefly.engine import pipeline


class FakeMessages:
    """Records what would have been sent to Claude and answers with fixed text."""

    def __init__(self, answer: str):
        self.answer = answer
        self.requests = []

    def create(self, **kwargs):
        self.requests.append(kwargs)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.answer)])


def test_run_step_sends_the_step_prompt_and_wraps_the_notes(monkeypatch):
    fake = FakeMessages("Priya - book the venue - 2026-06-03")
    monkeypatch.setattr(pipeline, "client", SimpleNamespace(messages=fake))

    answer = pipeline.run_step("actions", "Priya will book the venue by June 3. Maybe we try a new caterer.")

    assert answer == "Priya - book the venue - 2026-06-03"
    assert fake.requests[0]["system"].startswith("You pull action items out of meeting notes.")
    assert fake.requests[0]["messages"][0]["content"].startswith("<notes>\nPriya will book")
