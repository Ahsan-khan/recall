"""Tags each new recipe right after it is saved."""
import logging

from django.db.models.signals import post_save
from django.dispatch import receiver

from recipes.models import Recipe
from recipes.services.ai import RecipeAI

logger = logging.getLogger(__name__)

_ai = RecipeAI()


@receiver(post_save, sender=Recipe)
def tag_new_recipe(sender, instance, created, **kwargs):
    if not created or instance.tags:
        return
    try:
        tags = _ai.tag(instance.title, instance.ingredients)
    except Exception:
        logger.exception("Could not tag recipe %s", instance.pk)
        return
    # update() skips save(), so this does not fire post_save again.
    Recipe.objects.filter(pk=instance.pk).update(tags=",".join(tags))
