# Case: http_requests_anthropic
# Tests: raw HTTP with requests.post to api.anthropic.com, prompt inside the json= dict.
# Expected: SPEC 3 reads system and messages from the JSON body. Corpus convention: body slots
# are prefixed "body." (as in the SPEC 3 catalog example "body.messages"). The API key comes from
# os.environ, but it is a header, not prompt text.
import os

import requests

API_KEY = os.environ["ANTHROPIC_API_KEY"]

resp = requests.post(
    "https://api.anthropic.com/v1/messages",
    headers={"x-api-key": API_KEY, "anthropic-version": "2023-06-01"},
    json={
        "model": "claude-sonnet-4-5",
        "max_tokens": 256,
        "system": "You translate English to Spanish.",
        "messages": [{"role": "user", "content": "Good night, see you tomorrow."}],
    },
    timeout=30,
)
print(resp.json())
