# Project: py_pkg_layout (src/acme/prompts/__init__.py) - re-exports a constant under another
# name and imports the tone submodule into the package namespace.
from . import tone
from .support import SUPPORT_SYSTEM as SYSTEM
