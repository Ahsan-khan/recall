"""Tools the agents can use. Both read local files that the marketing team keeps up to date."""

import json
from pathlib import Path

from crewai.tools import tool

from launchpad.config import BRIEFS_DIR, MARKET_DATA


@tool("Competitor lookup")
def competitor_lookup(name: str) -> str:
    """Look up a competitor's lowest paid price, its tagline and the date we last checked them."""
    data = json.loads(Path(MARKET_DATA).read_text(encoding="utf-8"))
    entry = data.get(name.strip().lower())
    if entry is None:
        return f"No saved data for {name}."
    return f"{entry['name']}: from {entry['price']} per month. Tagline: {entry['tagline']}. Checked {entry['checked']}."


@tool("Product brief")
def read_product_brief(slug: str) -> str:
    """Read the product team's brief for a product, by its slug."""
    path = Path(BRIEFS_DIR) / f"{slug}.md"
    if not path.exists():
        return "There is no brief for that product yet."
    return path.read_text(encoding="utf-8")
