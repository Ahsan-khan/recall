# Case: http_gemini
# Tests: raw HTTP to generativelanguage.googleapis.com, with the URL and the JSON body each held
# in a module-level name (one hop each).
# Expected: the body's "contents" list is read (SPEC 3). Corpus convention for Gemini Content
# lists: one part per Content item, slot body.contents[i].parts, role from the item's "role"
# key or "user" when it has none; each {"text": ...} part is one text segment.
import os

import requests

URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
PAYLOAD = {"contents": [{"parts": [{"text": "Explain how AI works in a few words."}]}]}

resp = requests.post(URL, params={"key": os.environ["GEMINI_API_KEY"]}, json=PAYLOAD)
print(resp.json())
