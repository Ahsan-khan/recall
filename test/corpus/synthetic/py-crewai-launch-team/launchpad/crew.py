"""The launch crew: the three agents work through the three tasks in order."""

from crewai import Crew, Process

from launchpad.agents import launch_copywriter, market_researcher, positioning_strategist
from launchpad.tasks import launch_copy, market_scan, positioning

launch_crew = Crew(
    agents=[market_researcher, positioning_strategist, launch_copywriter],
    tasks=[market_scan, positioning, launch_copy],
    process=Process.sequential,
    verbose=False,
)


def run_launch(topic: str, audience: str, launch_date: str) -> str:
    """Runs the crew for one product and returns the launch copy as Markdown."""
    result = launch_crew.kickoff(inputs={"topic": topic, "audience": audience, "launch_date": launch_date})
    return result.raw
