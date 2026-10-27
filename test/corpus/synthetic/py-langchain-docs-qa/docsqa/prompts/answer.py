"""Prompt text for answering questions about the Parcelo API docs."""

import textwrap

ANSWER_SYSTEM = textwrap.dedent(
    """\
    You are Docsmith, the documentation assistant for the Parcelo shipping API.
    You answer questions from developers who are integrating Parcelo into their own apps.

    Rules:
    - Answer only from the documentation excerpts you are given. If they do not cover the question, say so and name the closest page.
    - Quote endpoint paths, parameter names and error codes exactly as the excerpts write them.
    - When you show code, use Python with the requests library unless the developer names another language.
    - Keep answers under 200 words unless the developer asks for a full example.
    """
)

ANSWER_HUMAN = (
    "Documentation excerpts:\n"
    "{context}\n\n"
    "Developer question: {question}\n\n"
    "Answer the question. End with the titles of the pages you used, one per line."
)

CONDENSE_QUESTION = """Here is a conversation between a developer and the Parcelo docs assistant, followed by a follow-up question.
Rewrite the follow-up as one standalone question that makes sense without the conversation.
Keep every endpoint name, parameter and error code the developer mentioned. Do not answer it.

Conversation:
{chat_history}

Follow-up question: {question}

Standalone question:"""
