# Project: py-crewai-yaml (crew.py)
# Tests: a CrewAI project with config/agents.yaml next to Python code that also defines an Agent and
# a Task inline.
# Expected: SPEC 3: because config/agents.yaml exists, one "unsupported" issue is reported (YAML
# prompts come in a later version; corpus convention: file config/agents.yaml, line 1). The inline
# Agent and Task are still read as usual.
from crewai import Agent, Crew, Task

writer = Agent(
    role="Technical Writer",
    goal="Explain features clearly",
    backstory="You have written developer docs for ten years.",
)

docs_task = Task(
    description="Write release notes for version 3.0.",
    expected_output="Five bullet points.",
    agent=writer,
)

crew = Crew(agents=[writer], tasks=[docs_task])
