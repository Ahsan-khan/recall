"""The three agents on the launch team."""

from crewai import LLM, Agent

from launchpad.config import ANALYST_MODEL, WRITER_MODEL
from launchpad.tools import competitor_lookup, read_product_brief

analyst_llm = LLM(model=ANALYST_MODEL, temperature=0.2)
writer_llm = LLM(model=WRITER_MODEL, temperature=0.7)

market_researcher = Agent(
    role="Market researcher",
    goal="Find out who buys products like {topic}, what they pay today, and which competitors they already use",
    backstory=(
        "You ran customer research at two B2B software startups before joining the launch team. "
        "You trust what customers do over what they say, so you look for pricing pages, review sites "
        "and job posts rather than press releases."
    ),
    tools=[competitor_lookup],
    llm=analyst_llm,
    allow_delegation=False,
)

positioning_strategist = Agent(
    role="Positioning strategist",
    goal="Decide how {topic} should be described to {audience} so that they see what makes it different within ten seconds",
    backstory="""You have written the positioning for more than forty launches.
You start from the one problem the buyer already admits to having, and you never use a word that competitors put in their headlines.""",
    llm=analyst_llm,
)

launch_copywriter = Agent(
    role="Launch copywriter",
    goal="Write launch copy for {topic} that {audience} will read to the end",
    backstory=(
        "You write short, concrete copy. You cut adjectives, keep sentences under twenty words, "
        "and always end with one clear next step for the reader."
    ),
    tools=[read_product_brief],
    llm=writer_llm,
)
