"""Claude helpers for Larder. Views and signal handlers each build one RecipeAI and call its methods."""
from pathlib import Path

import anthropic
from django.conf import settings

PLAN_PROMPT = (Path(__file__).resolve().parent.parent / "prompts" / "plan.txt").read_text(encoding="utf-8")


class RecipeAI:
    SYSTEM = (
        "You are the kitchen assistant inside Larder, a recipe box for home cooks. "
        "Suggest dishes that use what the cook already has, and list any extra ingredients they would need to buy. "
        "Give quantities in grams and millilitres, with cups in brackets for baking. "
        "If an idea needs special equipment, such as a stand mixer or a pressure cooker, say so in the first line."
    )

    TAGGER_SYSTEM = """You tag recipes so they are easy to find in a recipe box app.
Return between three and six lowercase tags, separated by commas, with no other text.
Use tags a home cook would search for: the main ingredient, the cuisine, the meal and any diet the dish fits.
Only add "vegan" or "gluten-free" when every ingredient in the list allows it."""

    TIP_SYSTEM = "You share short, practical kitchen tips. Give one tip in at most two sentences, with no list and no preamble."

    def __init__(self) -> None:
        self.client = anthropic.Anthropic()
        self.model = settings.LARDER_AI_MODEL

    def _text(self, response) -> str:
        return "".join(block.text for block in response.content if block.type == "text").strip()

    def suggest(self, pantry: str, servings: int) -> str:
        response = self.client.messages.create(
            model=self.model,
            max_tokens=1200,
            system=self.SYSTEM,
            messages=[
                {
                    "role": "user",
                    "content": f"Here is what I have: {pantry}\nI am cooking for {servings}. Give me three ideas for tonight.",
                },
            ],
        )
        return self._text(response)

    def tag(self, title: str, ingredients: str) -> list[str]:
        response = self.client.messages.create(
            model=self.model,
            max_tokens=100,
            system=RecipeAI.TAGGER_SYSTEM,
            messages=[{"role": "user", "content": f"Recipe: {title}\nIngredients:\n{ingredients}"}],
        )
        return [tag.strip() for tag in self._text(response).split(",") if tag.strip()]

    def plan_week(self, days: int, diet: str) -> str:
        response = self.client.messages.create(
            model=self.model,
            max_tokens=2500,
            system=PLAN_PROMPT,
            messages=[{"role": "user", "content": f"Plan {days} dinners. My diet: {diet}."}],
        )
        return self._text(response)

    def daily_tip(self) -> str:
        response = self.client.messages.create(
            model=self.model,
            max_tokens=120,
            system=self.TIP_SYSTEM,
            messages=[
                {
                    "role": "user",
                    "content": "Give me today's tip. Make it about prep, storage or knife skills, not about one recipe.",
                }
            ],
        )
        return self._text(response)
