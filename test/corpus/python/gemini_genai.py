# Case: gemini_genai
# Tests: google-genai models.generate_content with config=types.GenerateContentConfig(...),
# models.generate_content_stream with a plain dict config, and chats.create.
# Expected: config.system_instruction is read through both the constructor call and the dict
# (SPEC 3), and comes first. A string "contents" is one part; corpus convention: role "user",
# because Gemini treats a string as one user turn. chats.create has only the system part.
from google import genai
from google.genai import types

client = genai.Client()

response = client.models.generate_content(
    model="gemini-2.5-flash",
    contents="Explain how a rainbow forms.",
    config=types.GenerateContentConfig(
        system_instruction="You are a science teacher for ten-year-olds.",
        temperature=0.3,
    ),
)

for chunk in client.models.generate_content_stream(
    model="gemini-2.5-flash",
    contents="Write a limerick about a cat.",
    config={"system_instruction": "Keep it clean."},
):
    print(chunk.text)

chat = client.chats.create(
    model="gemini-2.5-flash",
    config=types.GenerateContentConfig(system_instruction="You are a travel agent."),
)
