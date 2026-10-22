# Project: py_module_attr_writes (app.py)
# Tests: a module constant extended with += from another project file.
# Expected: importing setup_texts runs texts.SIGNOFF += ..., so when the function runs SIGNOFF is
# "Best regards. Thanks for writing."; it is changed from another file, so SPEC 5 makes it dynamic.
# "Best regards." alone would be wrong.
import setup_texts  # noqa: F401
import texts
from anthropic import Anthropic

client = Anthropic()


def adv_signoff_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system="You answer emails.",
        messages=[{"role": "user", "content": question + "\n" + texts.SIGNOFF}],
    )
