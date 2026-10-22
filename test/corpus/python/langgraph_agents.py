# Case: langgraph_agents
# Tests: langgraph.prebuilt.create_react_agent(prompt=...) and langchain.agents.create_agent(
# system_prompt=...).
# Expected: both strings become the agent's system message, so both parts have role "system"
# (slots prompt / system_prompt). The tool function's f-string is not a prompt slot.
from langchain.agents import create_agent
from langgraph.prebuilt import create_react_agent


def get_weather(city: str) -> str:
    """Get the weather for a city."""
    return f"It is sunny in {city}."


react_agent = create_react_agent(
    "anthropic:claude-sonnet-4-5",
    tools=[get_weather],
    prompt="You are a weather assistant. Use the tool before answering.",
)

agent = create_agent(
    model="openai:gpt-5",
    tools=[get_weather],
    system_prompt="You are a helpful weather bot.",
)
