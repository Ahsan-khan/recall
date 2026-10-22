# Case: dict_prompt_lookups (adversarial)
# Tests: dict-of-prompts lookups: a key that is a wrapper parameter, a nested dict, a dict literal
# that repeats a key, a message dict that unpacks another dict after its own "content", and a dict
# changed by .update() after the literal.
# Expected: at each adv_run_task call the key is a literal, so PROMPTS[task] is that entry. In a
# dict display the last repeated key wins ("Be casual."). In {"content": "Overridden.",
# **BASE_MESSAGE} the unpacked dict comes later, so the content sent is "Base content."; showing
# "Overridden." would be wrong. UPDATED["tone"] was changed by .update(), so it is dynamic
# (SPEC 5: changed after the literal); "Be warm." would be wrong.
from openai import OpenAI

client = OpenAI()

PROMPTS = {
    "summarize": "Summarise the text in three bullets.",
    "translate": "Translate the text into French.",
}
NESTED = {"fr": {"greeting": "Bonjour !"}, "en": {"greeting": "Hello!"}}
DUPLICATE_KEYS = {"tone": "Be formal.", "tone": "Be casual."}
BASE_MESSAGE = {"role": "user", "content": "Base content."}
UPDATED = {"tone": "Be warm."}
UPDATED.update({"tone": "Be blunt."})


def adv_run_task(task, text):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": PROMPTS[task] + " " + DUPLICATE_KEYS["tone"]},
            {"role": "user", "content": text},
        ],
    )


def adv_lookup_misc(question):
    return client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": NESTED["fr"]["greeting"]},
            {"content": "Overridden.", **BASE_MESSAGE},
            {"role": "user", "content": question + " " + UPDATED["tone"]},
        ],
    )


adv_run_task("summarize", "The quarterly report is long.")
adv_run_task("translate", "Good morning.")
