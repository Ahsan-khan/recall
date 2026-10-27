"""Tools for the front desk agents (Agents SDK) and the housekeeping planner (ADK)."""

from agents import function_tool

from bellhop.rooms import checkouts_today, do_not_disturb_rooms

RESTAURANT_TABLES = {"18:00": 6, "18:30": 4, "19:00": 2, "19:30": 5, "20:00": 6, "20:30": 8}
SPA_SLOTS = ["09:00", "10:30", "13:00", "15:30", "17:00"]


@function_tool
def check_availability(time: str, people: int) -> str:
    """Check whether the Quayside restaurant has a table for this many people at this time today."""
    free = RESTAURANT_TABLES.get(time, 0)
    return "available" if free > 0 and people <= 6 else "not available"


@function_tool
def book_table(time: str, people: int, room: str) -> str:
    """Book a table at the Quayside restaurant for a guest. Only call this after the guest confirms."""
    if RESTAURANT_TABLES.get(time, 0) <= 0:
        return "That time is full."
    RESTAURANT_TABLES[time] -= 1
    return f"Booked for {people} at {time}, charged to room {room}."


@function_tool
def list_spa_slots() -> str:
    """List today's free spa slots."""
    return ", ".join(SPA_SLOTS)


def list_checkouts() -> list[str]:
    """Rooms whose guests check out today."""
    return checkouts_today()


def list_dnd_rooms() -> list[str]:
    """Rooms with the do-not-disturb sign on."""
    return do_not_disturb_rooms()
