"""Scheduled jobs. Run with `python -m claimwise.jobs` every Monday at 07:00."""

from claimwise.agents import digest_agent
from claimwise.policies import claims_last_week


def weekly_digest() -> str:
    """Summarises last week's claims for the claims team."""
    rows = claims_last_week()
    table = "\n".join(
        f"{r['id']} | {r['postcode']} | {r['peril']} | {r['amount']} | {'reopened' if r['reopened'] else 'new'}"
        for r in rows
    )
    result = digest_agent.run_sync(
        f"Here are this week's claims, one per line (id | postcode | peril | amount | status):\n{table}\n\nWrite the digest."
    )
    return result.output


if __name__ == "__main__":
    print(weekly_digest())
