from types import SimpleNamespace

from briefhound.llm import complete


def fake_response(text):
    message = SimpleNamespace(content=text)
    return SimpleNamespace(model="fake-model", choices=[SimpleNamespace(message=message)])


def test_complete_returns_the_reply_text(monkeypatch):
    sent = {}

    def fake_completion(**kwargs):
        sent.update(kwargs)
        return fake_response("Hello there.")

    monkeypatch.setattr("briefhound.llm.litellm.completion", fake_completion)

    assert complete("Reply with a short greeting.", "Say hello.") == "Hello there."
    assert sent["messages"][1]["content"] == "Say hello."
    assert sent["fallbacks"], "the fallback chain must always be sent"


def test_complete_turns_a_missing_reply_into_empty_text(monkeypatch):
    monkeypatch.setattr("briefhound.llm.litellm.completion", lambda **kwargs: fake_response(None))

    assert complete("Reply with one word.", "Anything.") == ""
