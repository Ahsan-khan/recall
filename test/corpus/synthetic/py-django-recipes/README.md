# Larder

A recipe box for home cooks, built with Django.

- Save recipes; each new recipe is tagged by Claude in the background (`recipes/signals.py`).
- "What can I make?" suggests dinners from the pantry saved on your profile.
- "Plan my week" writes a dinner plan with a shopping list. Its instructions live in `recipes/prompts/plan.txt`.
- The home page shows one kitchen tip a day.

## Running

```
pip install -r requirements.txt
export ANTHROPIC_API_KEY=...
python manage.py migrate
python manage.py runserver
```
