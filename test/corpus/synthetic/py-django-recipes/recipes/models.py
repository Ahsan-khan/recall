from django.conf import settings
from django.db import models
from django.utils.text import slugify


class Profile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    pantry = models.TextField(blank=True, help_text="What is in the cupboard, comma separated.")
    diet = models.CharField(max_length=80, blank=True, default="no restrictions")

    def __str__(self) -> str:
        return f"Profile of {self.user}"


class Recipe(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="recipes")
    title = models.CharField(max_length=200)
    slug = models.SlugField(max_length=220, unique=True)
    ingredients = models.TextField()
    method = models.TextField(blank=True)
    tags = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return self.title

    @classmethod
    def create_from_paste(cls, owner, title: str, pasted: str) -> "Recipe":
        """Saves a recipe pasted as plain text: everything before a blank line is the ingredient list."""
        ingredients, _, method = pasted.strip().partition("\n\n")
        return cls.objects.create(
            owner=owner,
            title=title.strip(),
            slug=slugify(title)[:200],
            ingredients=ingredients,
            method=method,
        )

    def tag_list(self) -> list[str]:
        return [t for t in self.tags.split(",") if t]
