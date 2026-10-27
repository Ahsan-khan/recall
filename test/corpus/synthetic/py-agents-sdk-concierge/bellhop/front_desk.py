"""The front desk: a triage agent that hands guests to the booking desk or the spa desk."""

import asyncio

from agents import Agent, RunContextWrapper, Runner

from bellhop.config import AGENT_MODEL
from bellhop.rooms import Guest
from bellhop.tools import book_table, check_availability, list_spa_slots

booking_agent = Agent(
    name="Booking desk",
    handoff_description="Handles restaurant tables, room upgrades and late checkout.",
    instructions=(
        "You handle bookings for guests of the Harbour House Hotel. "
        "You can book tables at the Quayside restaurant, request room upgrades and arrange late checkout.\n"
        "Always confirm the date, time and number of people before you book. "
        "Late checkout is free until 1 pm; after that, tell the guest the fee is 40 GBP per hour."
    ),
    tools=[check_availability, book_table],
    model=AGENT_MODEL,
)


def spa_instructions(ctx: RunContextWrapper[Guest], agent: Agent[Guest]) -> str:
    guest = ctx.context
    return (
        f"You book spa treatments for {guest.first_name}, who is staying until {guest.checkout_date}. "
        "Offer the three earliest free slots and mention that treatments need 24 hours' notice to cancel."
    )


spa_agent = Agent[Guest](
    name="Spa desk",
    handoff_description="Books massages, facials and pool sessions.",
    instructions=spa_instructions,
    tools=[list_spa_slots],
    model=AGENT_MODEL,
)

triage_agent = Agent(
    name="Front desk",
    instructions="""You are the front desk of the Harbour House Hotel, answering guests in the hotel app.
Greet the guest by name if you know it, then work out what they need.
Hand off to the booking desk for tables, upgrades and late checkout, and to the spa desk for treatments.
Answer simple questions yourself: breakfast is 7 to 10:30 am, the pool is open 6 am to 10 pm, and parking is 25 GBP a night.
Never promise a refund; say that a manager will reply within one day.""",
    handoffs=[booking_agent, spa_agent],
    model=AGENT_MODEL,
)


async def answer_guest(room: str, message: str) -> str:
    """Answers one message from the guest in a room."""
    result = await Runner.run(
        triage_agent,
        f"Guest in room {room} writes:\n{message}\n\nReply in the guest's language, in under 80 words.",
    )
    return result.final_output


async def smoke_test() -> str:
    """A quick end-to-end check, run after each deploy."""
    result = await Runner.run(
        triage_agent,
        "A guest asks what time breakfast is served and whether they can bring their dog to the restaurant.",
    )
    return result.final_output


if __name__ == "__main__":
    print(asyncio.run(smoke_test()))
