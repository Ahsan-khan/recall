# Case: dict_constants
# Tests: prompts kept in a module-level dict literal and read with literal keys, including a
# nested dict (PROMPTS["reply"]["system"]).
# Expected: SPEC 5 resolves dict literal members with a literal key, so both system contents are
# text from the dict. email_text is a parameter: a placeholder. The functions are never called.
from openai import OpenAI

client = OpenAI()

PROMPTS = {
    "classify": "Classify the email as spam or not spam.",
    "reply": {
        "system": "You draft polite email replies.",
    },
}


def classify_email(email_text):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": PROMPTS["classify"]},
            {"role": "user", "content": email_text},
        ],
    )


def draft_email_reply(email_text):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": PROMPTS["reply"]["system"]},
            {"role": "user", "content": "Reply to this email:\n" + email_text},
        ],
    )
