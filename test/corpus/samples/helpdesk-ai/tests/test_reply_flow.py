from unittest.mock import AsyncMock

import pytest

from app.prompts import BRAND_VOICE, STANDARD_TONE, WARM_TONE
from app.schemas import DraftReview
from app.workflows.replies.draft import write_draft
from app.workflows.replies.flow import finalize_draft
from app.workflows.replies.review import review_draft
from tests.fakes import claude_reply


@pytest.fixture
def no_house_rules(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.workflows.replies.review.get_setting", AsyncMock(return_value="None."))


async def test_write_draft_sends_the_voice_and_the_tone_of_the_customers_arm(ctx, fake_anthropic):
    fake_anthropic.messages.create.return_value = claude_reply("Hi Dana, ...")

    draft = await write_draft(ctx)

    assert draft == "Hi Dana, ..."
    system = fake_anthropic.messages.create.await_args.kwargs["system"]
    assert BRAND_VOICE in system
    assert system.endswith(WARM_TONE) or system.endswith(STANDARD_TONE)


async def test_review_draft_reads_the_verdict(ctx, fake_anthropic, no_house_rules):
    fake_anthropic.messages.create.return_value = claude_reply(
        '{"verdict": "fix", "problems": [{"quote": "we\'ll update you within the hour",'
        ' "rule": "No promised dates or times",'
        ' "fix": "We will update you as soon as we know more."}]}'
    )

    review = await review_draft(ctx)

    assert review.verdict == "fix"
    assert review.problems[0].quote == "we'll update you within the hour"


async def test_review_draft_counts_an_unreadable_answer_as_fix(ctx, fake_anthropic, no_house_rules):
    fake_anthropic.messages.create.return_value = claude_reply("Looks good to me!")

    review = await review_draft(ctx)

    assert review == DraftReview(verdict="fix")


def test_finalize_flags_a_blocked_draft_for_rewrite(ctx):
    ctx.review = DraftReview(verdict="block")

    finalize_draft(ctx)

    assert ctx.status == "needs_rewrite"


def test_finalize_adds_the_agent_signature(ctx):
    ctx.review = DraftReview(verdict="pass")

    finalize_draft(ctx)

    assert ctx.status == "ready"
    assert ctx.final_text.endswith("within the hour.\n\nPriya\nTallyfern Support")
