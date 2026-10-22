# Case: not_ai_lookalike
# Tests: a file full of AI-looking words that makes no AI call: "role"/"content" dicts, a
# system_prompt parameter, an "instructions" key, Message.objects.create (Django), a local
# generate_text function, an .invoke() method on a plain class, and API calls that appear only in
# a comment and inside a string.
# Expected: no catalog API is called, so there are no calls and no issues. (The words may make
# the file an AI candidate for the prefilter; the analyzer must still report nothing.)
# Example, never run: client.messages.create(model="claude", messages=[...])
from django.db import models


class Message(models.Model):
    role = models.CharField(max_length=20)
    content = models.TextField()


DOCS = "Call client.chat.completions.create(messages=...) to talk to the model."


def save_chat(system_prompt, text):
    record = {"role": "system", "content": system_prompt, "instructions": "Shown in the help panel."}
    Message.objects.create(role="user", content=text)
    completions = {"count": 3}
    return record, completions


def generate_text(topic):
    return f"Dear customer, here is your text about {topic}."


class Pipeline:
    def invoke(self, payload):
        return payload


Pipeline().invoke("Summarise the quarterly report.")
