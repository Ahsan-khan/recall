"""Feature flags and A/B experiments, bucketed by user id."""

from __future__ import annotations

import hashlib

PUNCHY_TITLES = "punchy-titles-2026-09"

_EXPERIMENTS: dict[str, tuple[str, ...]] = {
    PUNCHY_TITLES: ("control", "punchy"),
}


def variant_for(user_id: str, experiment: str) -> str:
    """The arm of `experiment` this user is in. The same user always lands in the same arm."""
    arms = _EXPERIMENTS.get(experiment)
    if not arms:
        return "control"
    digest = hashlib.sha256(f"{experiment}:{user_id}".encode("utf-8")).digest()
    return arms[digest[0] % len(arms)]
