# Case: gemini_legacy
# Tests: the legacy google.generativeai package: GenerativeModel(system_instruction=...) and
# model.generate_content("...").
# Expected: SPEC 3 lists both as call sites. The constructor holds the system part; the
# generate_content call holds the user text (positional argument 0, role "user").
import os

import google.generativeai as genai

genai.configure(api_key=os.environ["GEMINI_API_KEY"])

model = genai.GenerativeModel(
    "gemini-1.5-flash",
    system_instruction="You are a cat. Your name is Neko.",
)
response = model.generate_content("Good morning! How are you?")
print(response.text)
