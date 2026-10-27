"""The @fernbot help agent: a tool-use loop over the team's rota, calendar and runbooks."""
from bot.config import settings
from bot.llm import claude
from bot.prompts import AGENT_SYSTEM_BLOCKS
from bot.tools import TOOLS, run_tool


async def answer_question(question: str, asker: str) -> str:
    messages = [{"role": "user", "content": f"<@{asker}> asks: {question}"}]
    for _ in range(settings.max_agent_turns):
        response = await claude.messages.create(
            model=settings.agent_model,
            max_tokens=1024,
            system=AGENT_SYSTEM_BLOCKS,
            tools=TOOLS,
            messages=messages,
        )
        if response.stop_reason != "tool_use":
            return "".join(block.text for block in response.content if block.type == "text")
        messages.append({"role": "assistant", "content": response.content})
        results = []
        for block in response.content:
            if block.type == "tool_use":
                results.append({"type": "tool_result", "tool_use_id": block.id, "content": run_tool(block.name, block.input)})
        messages.append({"role": "user", "content": results})
    return "I could not finish looking that up. Try asking in #eng-help."
