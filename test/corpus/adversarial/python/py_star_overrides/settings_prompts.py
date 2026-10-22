# Project: py_star_overrides (settings_prompts.py) - a literal, then an optional star import of a
# local override module that is not in the project (such files are often git-ignored).
GREETING = "Hello from settings."

try:
    from local_prompt_overrides import *  # noqa: F401,F403
except ImportError:
    pass
