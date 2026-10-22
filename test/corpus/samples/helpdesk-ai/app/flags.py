"""Feature flags and A/B experiments.

Bucketing is stable: the same customer always lands in the same arm, so a customer never sees the
reply tone change from one email to the next.
"""

import hashlib

from app.config import settings


class FeatureFlags:
    def __init__(self, rollouts: dict[str, int]) -> None:
        # flag name -> percentage of units (customers) in the variant arm
        self._rollouts = rollouts

    def in_variant(self, flag: str, unit_id: int | str) -> bool:
        """Whether this unit is in the variant arm of `flag`."""
        percent = self._rollouts.get(flag, 0)
        bucket = int(hashlib.sha256(f"{flag}:{unit_id}".encode()).hexdigest()[:8], 16) % 100
        return bucket < percent


flags = FeatureFlags({"reply-tone-warm": settings.reply_tone_warm_rollout})
