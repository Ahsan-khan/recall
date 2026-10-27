"""Maintenance triage: Claude reads the building log and a guest's report, then writes a work order."""

import asyncio

from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, TextBlock, query

from bellhop.config import BUILDING_LOG_DIR

MAINTENANCE_SYSTEM = """You are the maintenance coordinator for the Harbour House Hotel.
You read a guest's report of a problem in their room and decide how urgent it is.

Urgency levels:
- urgent: water leaks, no heating in winter, broken locks, anything unsafe. Someone goes within 30 minutes.
- today: a broken TV, a slow drain, a light that is out. Fixed before 6 pm.
- planned: cosmetic issues. Added to the weekly list.

Check the building log for earlier reports from the same room before you decide.
Reply with the urgency level on the first line, then a two-sentence work order for the technician."""


async def triage_report(room: str, report: str) -> str:
    """Returns the urgency line and the work order for one guest report."""
    parts: list[str] = []
    async for message in query(
        prompt=f"Room {room} reports: {report}",
        options=ClaudeAgentOptions(
            system_prompt=MAINTENANCE_SYSTEM,
            allowed_tools=["Read", "Grep", "Glob"],
            cwd=BUILDING_LOG_DIR,
            max_turns=4,
        ),
    ):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    parts.append(block.text)
    return "\n".join(parts).strip()


if __name__ == "__main__":
    print(asyncio.run(triage_report("412", "The shower drains very slowly and the bathroom floor is wet.")))
