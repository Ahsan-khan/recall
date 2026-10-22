# Case: openai_agents_sdk
# Tests: the OpenAI Agents SDK Agent(instructions=...), once with a literal and once with a
# function passed as instructions.
# Expected: the literal is read as text. A function given as instructions builds the prompt
# at runtime, so that part is dynamic (expr: the function name as written) and that call has
# no readable text: unresolved. (No Runner.run here: running an agent also sends text, and that
# API is outside SPEC 3's required list.)
from agents import Agent


def dynamic_instructions(context, agent):
    return f"The user's name is {context.context.name}. Help them."


haiku_agent = Agent(
    name="Assistant",
    instructions="You only respond in haikus.",
)

personal_agent = Agent(
    name="Personal",
    instructions=dynamic_instructions,
)
