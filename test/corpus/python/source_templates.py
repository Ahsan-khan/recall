# Case: source_templates
# Tests: literal prompt definitions are visible even without a statically resolved AI call.
# Expected: two exact source templates, no invented AI calls, braces kept as source text.
DEFAULT_SYSTEM_PROMPT = "Be precise."
DEFAULT_USER_TEMPLATE = "Goal: {goal}"
