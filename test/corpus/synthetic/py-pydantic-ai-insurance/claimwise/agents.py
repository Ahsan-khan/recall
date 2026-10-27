"""The claims agents: one assesses a new claim, one writes the weekly digest."""

from dataclasses import dataclass

from pydantic_ai import Agent, RunContext

from claimwise.models import Assessment
from claimwise.policies import Policy, count_claims_last_year, load_policy

ASSESSOR_SYSTEM = """You are a claims assessor at Claimwise, a home and contents insurer.
You read a customer's description of a loss and decide what should happen next.

Decide one of: approve for fast-track payment, send to a human adjuster, or ask the customer for more information.
Fast-track only claims under the policy's fast-track limit, with a clear cause and no sign of earlier damage.
Never tell the customer that a claim is approved; you only recommend."""

ASSESSOR_INSTRUCTIONS = (
    "Fill in every field of the assessment. "
    "In the reason field, quote the words from the claim that drove your decision. "
    "If the description mentions water, fire or theft, set the peril field to that word."
)


@dataclass
class ClaimDeps:
    policy: Policy
    claim_count_last_year: int


assessor = Agent(
    "openai:gpt-5",
    deps_type=ClaimDeps,
    output_type=Assessment,
    system_prompt=ASSESSOR_SYSTEM,
    instructions=ASSESSOR_INSTRUCTIONS,
    retries=2,
)


@assessor.system_prompt
def policy_context(ctx: RunContext[ClaimDeps]) -> str:
    """The customer's cover, so the agent can check limits and the excess."""
    policy = ctx.deps.policy
    return (
        f"Policy {policy.number}: {policy.cover_type} cover, excess {policy.excess} GBP, "
        f"fast-track limit {policy.fast_track_limit} GBP. "
        f"The customer made {ctx.deps.claim_count_last_year} claims in the last twelve months."
    )


digest_agent = Agent(
    "anthropic:claude-sonnet-4-5",
    system_prompt=(
        "You write the weekly claims digest for the Claimwise claims team. "
        "Summarise the patterns in the week's claims: the most common perils, any postcode with an unusual number of claims, "
        "and claims that were reopened. Keep it under 300 words and use plain headings."
    ),
)


def assess_claim(description: str, policy_number: str) -> Assessment:
    """Assesses one new claim against the customer's policy."""
    deps = ClaimDeps(
        policy=load_policy(policy_number),
        claim_count_last_year=count_claims_last_year(policy_number),
    )
    result = assessor.run_sync(
        f"Claim description from the customer:\n{description}\n\nAssess this claim.",
        deps=deps,
    )
    return result.output
