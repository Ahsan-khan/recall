# Case: crewai_inline
# Tests: CrewAI Agent(role, goal, backstory) and Task(description, expected_output) written
# inline in Python (no YAML config).
# Expected: one call site per constructor. Parts follow the catalog slot order: role, goal,
# backstory for Agent; description, expected_output for Task. Crew(...) holds no prompt text.
from crewai import Agent, Crew, Task

researcher = Agent(
    role="Senior Research Analyst",
    goal="Uncover the latest developments in battery chemistry",
    backstory="You work at a leading tech think tank and love precise sources.",
    verbose=True,
)

research_task = Task(
    description="Research the three most promising solid-state battery startups.",
    expected_output="A bullet list with one line per startup.",
    agent=researcher,
)

crew = Crew(agents=[researcher], tasks=[research_task])
