"""The trip-planning graph: research the destination, draft a plan, then review it."""

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import END, START, StateGraph

from wayfarer.config import PLANNER_MODEL
from wayfarer.prompts import PLAN_SYSTEM, RESEARCH_SYSTEM, REVIEW_SYSTEM
from wayfarer.state import TripState

llm = ChatAnthropic(model=PLANNER_MODEL, temperature=0.4, max_tokens=4000)


def research_destination(state: TripState) -> dict:
    """Step 1: research notes for the destination and dates."""
    notes = llm.invoke(
        [
            SystemMessage(content=RESEARCH_SYSTEM),
            HumanMessage(
                content=f"Destination: {state['destination']}\nDates: {state['start_date']} to {state['end_date']}\n\nWrite the research notes."
            ),
        ]
    )
    return {"research_notes": notes.content}


def draft_itinerary(state: TripState) -> dict:
    """Step 2: a day-by-day plan built from the notes."""
    plan = llm.invoke(
        [
            ("system", PLAN_SYSTEM),
            (
                "human",
                f"Traveller interests: {', '.join(state['interests'])}\n"
                f"Daily budget: {state['daily_budget']} {state['currency']}\n\n"
                f"Research notes:\n{state['research_notes']}\n\n"
                "Write the day-by-day plan.",
            ),
        ]
    )
    return {"itinerary": plan.content}


def review_itinerary(state: TripState) -> dict:
    """Step 3: a second pass that fixes packed days and closures."""
    reviewed = llm.invoke(
        [
            SystemMessage(content=REVIEW_SYSTEM),
            HumanMessage(content=state["itinerary"]),
        ]
    )
    return {"itinerary": reviewed.content, "reviewed": True}


def build_graph():
    builder = StateGraph(TripState)
    builder.add_node("research", research_destination)
    builder.add_node("plan", draft_itinerary)
    builder.add_node("review", review_itinerary)
    builder.add_edge(START, "research")
    builder.add_edge("research", "plan")
    builder.add_edge("plan", "review")
    builder.add_edge("review", END)
    return builder.compile()


trip_graph = build_graph()


def plan_trip(request: dict) -> dict:
    """Runs the whole graph for one trip request and returns the final state."""
    return trip_graph.invoke(
        {
            "destination": request["destination"],
            "start_date": request["start_date"],
            "end_date": request["end_date"],
            "interests": request.get("interests", []),
            "daily_budget": request.get("daily_budget", 150),
            "currency": request.get("currency", "EUR"),
        }
    )
