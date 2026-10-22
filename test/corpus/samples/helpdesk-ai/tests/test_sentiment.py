from unittest.mock import AsyncMock

import pytest

from app.features.sentiment import tag_sentiment


@pytest.fixture
def fake_complete(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    fake = AsyncMock()
    monkeypatch.setattr("app.features.sentiment.complete", fake)
    return fake


async def test_tag_sentiment_reads_a_one_word_answer(fake_complete):
    fake_complete.return_value = "Angry."

    label = await tag_sentiment("Third failed pay run this quarter. Cancel our account today.")

    assert label == "angry"
    _system, user = fake_complete.await_args.args
    assert user == "<message>\nThird failed pay run this quarter. Cancel our account today.\n</message>"


async def test_tag_sentiment_treats_an_unexpected_answer_as_neutral(fake_complete):
    fake_complete.return_value = "The customer seems fine."

    label = await tag_sentiment("Can I export my invoices to CSV?")

    assert label == "neutral"
