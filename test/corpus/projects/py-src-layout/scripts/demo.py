# Project: py-src-layout (scripts/demo.py)
# Tests: a script outside the package that imports it as "acme_bot" (resolved through src/) and
# calls the wrapper with a literal.
# Expected: this call is the call site: instructions from prompts/system.py, input built by the
# helper with "A-1001" substituted for order_id.
from acme_bot.bot import ask_about_order

print(ask_about_order("A-1001"))
