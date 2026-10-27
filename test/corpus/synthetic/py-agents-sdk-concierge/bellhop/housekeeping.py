"""Housekeeping planner: Google ADK agents that order the day's room cleaning."""

from google.adk.agents import LlmAgent

from bellhop.config import ADK_MODEL
from bellhop.tools import list_checkouts, list_dnd_rooms

linen_planner = LlmAgent(
    name="linen_planner",
    model=ADK_MODEL,
    description="Works out how many sheets and towels each floor needs today.",
    instruction=(
        "Count the rooms on each floor that need a full change today: every checkout, plus every stay of three nights or more. "
        "Add two spare sets per floor. Reply with a table of floor, sheets and towels."
    ),
    tools=[list_checkouts],
)

housekeeping_planner = LlmAgent(
    name="housekeeping_planner",
    model=ADK_MODEL,
    global_instruction="You work for the Harbour House Hotel. Never share a guest's name or room number outside the hotel staff.",
    instruction="""You plan the order in which housekeepers clean rooms today, for the shift lead {shift_lead}.
Clean checkout rooms first, starting with rooms that have an early check-in booked.
Skip rooms with the do-not-disturb sign on and list them at the end, so the shift lead can follow up after 2 pm.
Give each housekeeper no more than 14 rooms.""",
    sub_agents=[linen_planner],
    tools=[list_checkouts, list_dnd_rooms],
)

root_agent = housekeeping_planner
