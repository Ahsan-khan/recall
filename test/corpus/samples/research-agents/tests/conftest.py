"""Shared fixtures. No test talks to a real model: AI calls are faked or monkeypatched."""

import os

import pytest

# The SDK clients are built when their modules are imported and want a key to exist.
# These placeholders are never sent anywhere.
os.environ.setdefault("ANTHROPIC_API_KEY", "test-key-not-real")
os.environ.setdefault("OPENAI_API_KEY", "test-key-not-real")
os.environ.setdefault("GEMINI_API_KEY", "test-key-not-real")
os.environ.setdefault("SERPER_API_KEY", "test-key-not-real")

from briefhound.storage import ReportStore  # noqa: E402


@pytest.fixture
def store(tmp_path):
    return ReportStore(tmp_path / "briefhound-test.sqlite3")
