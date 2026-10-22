# Project: py-imports (shared/__init__.py) - re-exports GREETING from shared/texts.py.
from .texts import GREETING

__all__ = ["GREETING"]
