"""Weekly digest: a CrewAI crew whose agents and tasks are written in config/agents.yaml and
config/tasks.yaml (the layout `crewai create crew` generates), so editors can change the wording
without touching code.

The scheduler runs it every Friday: `briefhound digest`.
"""

from __future__ import annotations

from crewai import Agent, Crew, Process, Task
from crewai.project import CrewBase, agent, crew, task

from briefhound.settings import settings


@CrewBase
class DigestCrew:
    """Picks the week's most useful findings and writes the subscriber digest."""

    agents_config = "config/agents.yaml"
    tasks_config = "config/tasks.yaml"

    @agent
    def editor(self) -> Agent:
        return Agent(config=self.agents_config["editor"], llm=settings.crew_model, verbose=False)

    @agent
    def copywriter(self) -> Agent:
        return Agent(config=self.agents_config["copywriter"], llm=settings.crew_model, verbose=False)

    @task
    def pick_highlights(self) -> Task:
        return Task(config=self.tasks_config["pick_highlights"])

    @task
    def write_digest(self) -> Task:
        return Task(config=self.tasks_config["write_digest"])

    @crew
    def crew(self) -> Crew:
        return Crew(agents=self.agents, tasks=self.tasks, process=Process.sequential, verbose=False)


def run_weekly_digest(week_of: str, report_summaries: str) -> str:
    """Writes the digest for the week that starts on `week_of` (YYYY-MM-DD)."""
    result = DigestCrew().crew().kickoff(inputs={"week_of": week_of, "report_summaries": report_summaries})
    return result.raw
