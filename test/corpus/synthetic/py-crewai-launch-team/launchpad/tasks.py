"""The launch tasks, run in order: market scan, positioning, launch copy."""

import textwrap

from crewai import Task

from launchpad.agents import launch_copywriter, market_researcher, positioning_strategist

market_scan = Task(
    description=textwrap.dedent(
        """\
        Research the market for {topic}, a product for {audience}.

        Find:
        - the five closest competitors, with their lowest paid price and their main promise;
        - three complaints that buyers repeat in public reviews of those competitors;
        - the job titles of the people who usually approve buying a tool like this.

        Use the competitor lookup tool for each competitor. Cite a source for every price.
        """
    ),
    expected_output="A Markdown report with three sections: Competitors (a table), Complaints, and Buyers.",
    agent=market_researcher,
)

positioning = Task(
    description=(
        "Using the market report, write the positioning for {topic}. "
        "Name the one problem {audience} already admit to, the alternative they use today, "
        "and the single reason {topic} is better for them. "
        "The launch date is {launch_date}; mention it only if timing matters to the buyer."
    ),
    expected_output=(
        "A positioning statement of at most three sentences, followed by three headline options "
        "and the reason each one could work."
    ),
    agent=positioning_strategist,
    context=[market_scan],
)

launch_copy = Task(
    description=(
        "Write the launch announcement for {topic}. Use the positioning statement and the "
        "strongest headline. Write one blog post, one email to existing customers, and three "
        "social posts of at most 280 characters each."
    ),
    expected_output="The blog post, the email and the three social posts, each under its own Markdown heading.",
    agent=launch_copywriter,
    context=[positioning],
    output_file="output/launch_copy.md",
)
