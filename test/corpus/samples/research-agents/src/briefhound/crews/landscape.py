"""Landscape brief: a two-agent CrewAI crew that maps who matters in a field.

The scout searches the web; the analyst turns the scout's list into a short brief. CrewAI fills
in {topic} in the texts below when the crew is kicked off.
"""

from __future__ import annotations

import textwrap

from crewai import Agent, Crew, Process, Task
from crewai_tools import ScrapeWebsiteTool, SerperDevTool

from briefhound.settings import settings


def build_landscape_crew() -> Crew:
    """A fresh crew for each run, so two runs never share agents or task output."""
    scout = Agent(
        role="Landscape scout",
        goal="Find the companies, research groups and open-source projects that matter most in {topic}",
        backstory=(
            "You spent eight years as an analyst at a technology research firm. You know that the "
            "loudest company in a field is rarely the most important one, so you look for evidence: "
            "paying customers, funding, peer-reviewed papers and shipped products."
        ),
        tools=[SerperDevTool(n_results=10), ScrapeWebsiteTool()],
        llm=settings.crew_model,
        allow_delegation=False,
        max_iter=15,
    )
    analyst = Agent(
        role="Landscape analyst",
        goal="Explain who leads in {topic}, who is catching up, and why",
        backstory=(
            "You write the market briefs that our clients' executives read on their phones between "
            "meetings. You never pad, and you never state a ranking you cannot back up."
        ),
        llm=settings.crew_model,
        allow_delegation=False,
    )
    scan = Task(
        description=textwrap.dedent("""\
            Search the web for the organizations that matter in {topic} today.

            For each one, find:
            - what it does, in one sentence;
            - the evidence that it matters (customers, funding, papers or shipped products), with links;
            - the most recent news about it from the last twelve months, with the date.

            Cover at least eight organizations, and include at least two that are not companies.
            """),
        expected_output=(
            "A list of eight to twelve organizations. For each: name, type (company, lab or open-source "
            "project), a one-sentence description, the evidence with links, and the date of the latest news."
        ),
        agent=scout,
    )
    brief = Task(
        description=(
            "Using the scout's list, write a landscape brief on {topic} for a reader who has five "
            "minutes. Group the organizations into leaders, challengers and ones to watch. For each "
            "group, say what its members have in common and what sets them apart. Close with the two "
            "developments most likely to change the picture in the next twelve months."
        ),
        expected_output=(
            "A Markdown brief of 400 to 600 words with three sections (Leaders, Challengers, Ones to "
            "watch) and a closing paragraph. Every claim links to a source the scout found."
        ),
        agent=analyst,
        context=[scan],
    )
    return Crew(agents=[scout, analyst], tasks=[scan, brief], process=Process.sequential, verbose=False)


def run_landscape_scan(topic: str) -> str:
    """Runs the crew for one topic and returns the brief as Markdown."""
    result = build_landscape_crew().kickoff(inputs={"topic": topic})
    return result.raw
