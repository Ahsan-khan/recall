"""The in-trip concierge: a ReAct agent with flight search and weather tools."""

from langchain_openai import ChatOpenAI
from langgraph.prebuilt import create_react_agent

from wayfarer.config import CONCIERGE_MODEL
from wayfarer.prompts import CONCIERGE_PROMPT
from wayfarer.tools import check_weather, search_flights

model = ChatOpenAI(model=CONCIERGE_MODEL, temperature=0)

concierge = create_react_agent(model, tools=[search_flights, check_weather], prompt=CONCIERGE_PROMPT)


def ask_concierge(trip_id: str, question: str) -> str:
    """Answers one traveller question in the thread of their trip."""
    result = concierge.invoke(
        {
            "messages": [
                {
                    "role": "user",
                    "content": f"Trip reference: {trip_id}\nThe traveller asks: {question}\nAnswer in at most five sentences.",
                }
            ]
        },
        config={"configurable": {"thread_id": trip_id}},
    )
    return result["messages"][-1].content
