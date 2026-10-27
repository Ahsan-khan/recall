from django.apps import AppConfig


class RecipesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "recipes"

    def ready(self) -> None:
        # Connects the post_save handler that tags new recipes.
        from recipes import signals  # noqa: F401
