# Project: py_star_overrides (app.py)
# Tests: star imports that rebind a name: a literal followed by a star import that also defines
# it, a name imported from a module that ends with an optional star import from outside the
# project, and a name that reaches this file through two star imports.
# Expected: "from defaults import *" runs after SYSTEM = ..., so SYSTEM is rebound (to
# "Defaults system."): assigned in more than one place, dynamic; "App default system." would be
# wrong. GREETING may be replaced by local_prompt_overrides, which the scanner cannot see, so it is
# dynamic. TIP is bound in kit2 by its star import and kit2 has no __all__, so "from kit2 import *"
# brings it here: "Tip from kit2/inner.py.".
from anthropic import Anthropic

SYSTEM = "App default system."

from defaults import *  # noqa: E402,F403
from kit2 import *  # noqa: E402,F403
from settings_prompts import GREETING  # noqa: E402

client = Anthropic()


def adv_override_reply(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=SYSTEM,
        messages=[{"role": "user", "content": GREETING + " " + question + " " + TIP}],
    )
