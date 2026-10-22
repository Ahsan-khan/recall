# Project: py_pkg_layout (src/acme/agents/reply.py)
# Tests: prompts from other packages: two-dot relative imports of a package attribute and of a
# re-exported alias, an absolute import through the src/ layout with an alias, "import a.b.c as m",
# a top-level package outside src/, and a wrapper in a sibling module.
# Expected: every name reaches its literal (SPEC 5 imports), and the call goes through the
# adv_complete wrapper, so this call is the call site; adv_pkg_reply is never called, so
# "question" stays a placeholder.
import acme.prompts.support as support_mod
from acme.prompts.tone import WARM as WARM_TONE
from shared_prompts.legal import DISCLAIMER

from ..llm import adv_complete
from ..prompts import SYSTEM, tone


def adv_pkg_reply(question):
    return adv_complete(
        SYSTEM + " " + tone.WARM,
        question + "\n\n" + DISCLAIMER + " " + WARM_TONE + " (" + support_mod.SUPPORT_SYSTEM + ")",
    )
