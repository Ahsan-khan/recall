# Project: py_star_imports (texts.py) - __all__ grows with +=; GREETING is not exported.
__all__ = ["SIGNOFF"]
__all__ += ["RULES"]

GREETING = "Hello from texts (not exported)."
SIGNOFF = "Best regards."
RULES = "Be accurate."
