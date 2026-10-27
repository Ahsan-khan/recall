"""The shared google-genai client."""

from google import genai

from inkwell.config import settings

client = genai.Client(api_key=settings.gemini_api_key)
