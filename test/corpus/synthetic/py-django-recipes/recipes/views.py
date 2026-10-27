from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_POST

from recipes.models import Recipe
from recipes.services.ai import RecipeAI

ai = RecipeAI()

MAX_SERVINGS = 12
MAX_DAYS = 7


@login_required
def home(request):
    recipes = Recipe.objects.filter(owner=request.user)[:20]
    return render(request, "recipes/home.html", {"recipes": recipes, "tip": ai.daily_tip()})


@login_required
def recipe_detail(request, slug):
    recipe = get_object_or_404(Recipe, slug=slug, owner=request.user)
    return render(request, "recipes/detail.html", {"recipe": recipe})


@login_required
@require_POST
def paste_recipe(request):
    title = request.POST.get("title", "").strip()
    pasted = request.POST.get("pasted", "")
    if not title or not pasted.strip():
        messages.error(request, "Give the recipe a title and paste the ingredients.")
        return redirect("recipes:home")
    recipe = Recipe.create_from_paste(request.user, title, pasted)
    messages.success(request, f"Saved {recipe.title}. Tags will appear in a moment.")
    return redirect("recipes:detail", slug=recipe.slug)


@login_required
def pantry_ideas(request, servings):
    if servings > MAX_SERVINGS:
        messages.warning(request, f"Larder plans for up to {MAX_SERVINGS} people.")
        return redirect("recipes:home")
    ideas = ai.suggest(request.user.profile.pantry, servings)
    return render(request, "recipes/ideas.html", {"ideas": ideas, "servings": servings})


@login_required
def week_plan(request, days):
    if days > MAX_DAYS:
        return redirect("recipes:plan", days=MAX_DAYS)
    plan = ai.plan_week(days, request.user.profile.diet)
    return render(request, "recipes/plan.html", {"plan": plan, "days": days})
