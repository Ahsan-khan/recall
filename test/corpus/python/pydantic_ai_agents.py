# Case: pydantic_ai_agents
# Tests: Pydantic AI Agent(system_prompt=...) and Agent(instructions=...), each extended by a
# decorated function (@agent.system_prompt / @agent.instructions).
# Expected: the literal keyword texts are read as text. SPEC 3 says each decorated function
# becomes a dynamic part of that agent's prompt. Corpus convention: the dynamic part comes after
# the literal one, has the same role and slot, and its expr is the function's name.
from pydantic_ai import Agent, RunContext

support_agent = Agent(
    "openai:gpt-5",
    deps_type=str,
    system_prompt="You are a support agent for Acme Bank.",
)


@support_agent.system_prompt
def add_customer_name(ctx: RunContext[str]) -> str:
    return f"The customer's name is {ctx.deps}."


order_agent = Agent(
    "anthropic:claude-sonnet-4-5",
    instructions="Extract the order number and the items.",
)


@order_agent.instructions
def add_today() -> str:
    return "Today is a weekday."
