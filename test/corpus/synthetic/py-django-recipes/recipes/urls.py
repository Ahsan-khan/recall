from django.urls import path

from recipes import views

app_name = "recipes"

urlpatterns = [
    path("", views.home, name="home"),
    path("recipes/new/", views.paste_recipe, name="paste"),
    path("recipes/<slug:slug>/", views.recipe_detail, name="detail"),
    path("ideas/<int:servings>/", views.pantry_ideas, name="ideas"),
    path("plan/<int:days>/", views.week_plan, name="plan"),
]
