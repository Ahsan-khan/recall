# Case: string_prefixes
# Tests: string prefixes in either case: u"..." and U'...' (no-ops) joined by implicit
# concatenation, an uppercase F-string, and raw f-strings written fR"..." and Rf'...'.
# Expected: SPEC 5 (any prefix case; u is a no-op): u/U literals are plain strings and F works like
# f. fR and Rf are raw f-strings, so their backslashes stay as written while each {folder} is a
# placeholder. prefixed_prompt is never called, so its parameters stay placeholders.
from openai import OpenAI

client = OpenAI()


def prefixed_prompt(topic, folder):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": u"You are concise. " U'Use plain words.'},
            {"role": "user", "content": F"Topic: {topic}."},
            {"role": "user", "content": fR"Files in {folder}\*.txt" + Rf' and {folder}\logs'},
        ],
    )
