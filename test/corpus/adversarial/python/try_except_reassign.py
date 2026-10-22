# Case: try_except_reassign (adversarial)
# Tests: names bound inside try statements: an import with a fallback literal in except, a
# literal assigned once in a try body whose handler only re-raises, a literal changed again in
# finally, a file read with a fallback literal, and a local reassigned inside try.
# Expected: SPEC 5: a name assigned in more than one place is dynamic, so SYSTEM, TONE, FOOTER and
# prompt are dynamic and neither fallback literal is shown as the value. GREETING has one binding
# and the handler re-raises, so if the program runs at all GREETING is "Hello there.".
from adv_extras import load_extra
from anthropic import Anthropic

client = Anthropic()

try:
    from adv_private_prompts import SYSTEM_OVERRIDE as SYSTEM
except ImportError:
    SYSTEM = "You are the default assistant."

try:
    GREETING = "Hello there."
except Exception:
    raise

try:
    FOOTER = "Thanks."
finally:
    FOOTER = FOOTER + " Goodbye."

try:
    TONE = open("tone.txt", encoding="utf-8").read()
except FileNotFoundError:
    TONE = "Be neutral."


def adv_try_reply(question):
    prompt = "Question: " + question
    try:
        prompt = prompt + " " + load_extra()
    except Exception:
        pass
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=SYSTEM + " " + TONE,
        messages=[
            {"role": "user", "content": GREETING + " " + prompt},
            {"role": "assistant", "content": FOOTER},
        ],
    )
