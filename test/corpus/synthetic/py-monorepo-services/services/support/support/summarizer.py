"""Ticket thread summaries for the agent sidebar.

The model client is passed in, so the API uses the real OpenAI client and the tests use a fake.
"""

from shared_prompts.support import THREAD_SUMMARY_SYSTEM


class Summarizer:
    def __init__(self, client, model: str = "gpt-4.1-mini"):
        self.client = client
        self.model = model

    def summarize_thread(self, thread_text: str, product: str) -> str:
        """A short summary of one ticket thread, for the agent who picks it up next."""
        response = self.client.chat.completions.create(
            model=self.model,
            messages=[
                {"role": "system", "content": THREAD_SUMMARY_SYSTEM},
                {
                    "role": "user",
                    "content": f"Product: {product}\n\nThread, oldest message first:\n{thread_text}\n\n"
                    "Summarize it for the next agent.",
                },
            ],
            temperature=0.2,
        )
        return response.choices[0].message.content.strip()
