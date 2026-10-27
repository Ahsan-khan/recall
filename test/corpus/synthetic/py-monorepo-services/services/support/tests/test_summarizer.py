from types import SimpleNamespace

from shared_prompts.support import THREAD_SUMMARY_SYSTEM
from support.summarizer import Summarizer


class FakeCompletions:
    """Stands in for client.chat.completions: records each request and returns a fixed reply."""

    def __init__(self, reply: str):
        self.reply = reply
        self.requests = []

    def create(self, **kwargs):
        self.requests.append(kwargs)
        message = SimpleNamespace(content=self.reply)
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


class FakeOpenAI:
    def __init__(self, reply: str):
        self.chat = SimpleNamespace(completions=FakeCompletions(reply))


def test_summary_uses_the_shared_prompt_and_strips_the_answer():
    fake = FakeOpenAI("  Customer was charged twice for March; refund issued, 3-5 business days.  ")
    summarizer = Summarizer(fake)

    summary = summarizer.summarize_thread(
        "Customer: I was charged twice for March.\nAgent: Sorry about that. I have refunded the second charge.",
        "Tidewater Pay",
    )

    assert summary == "Customer was charged twice for March; refund issued, 3-5 business days."
    sent = fake.chat.completions.requests[0]
    assert sent["messages"][0]["content"] == THREAD_SUMMARY_SYSTEM
