"""Sentiment tags: a one-word mood on every inbound customer message, shown as a badge in the queue.

Agents use it to spot customers who are losing patience before the third email, not after.
"""

from app.llm import complete
from app.storage import set_message_sentiment

SENTIMENT_LABELS = ("positive", "neutral", "frustrated", "angry")

SENTIMENT_SYSTEM = (
    "You label the mood of one message a customer sent to Tallyfern support.\n"
    "Answer with exactly one word: positive, neutral, frustrated or angry.\n"
    "- positive: thanks, praise or relief.\n"
    "- neutral: a plain question or report, even about a serious problem.\n"
    "- frustrated: unhappy, but still working with us.\n"
    "- angry: insults, threats to cancel or to dispute a charge, or the same complaint again.\n"
    "Judge the customer's feelings, not the topic: a calm message about a failed pay run is neutral."
)


async def tag_sentiment(text: str) -> str:
    """One of SENTIMENT_LABELS for a customer message. Anything unexpected counts as neutral."""
    answer = await complete(SENTIMENT_SYSTEM, f"<message>\n{text}\n</message>", max_tokens=5)
    label = answer.strip().strip(".").lower()
    return label if label in SENTIMENT_LABELS else "neutral"


async def record_sentiment(message_id: int, text: str) -> None:
    """Background task (app/api/inbound.py): tag one message and store the label."""
    label = await tag_sentiment(text)
    await set_message_sentiment(message_id, label)
