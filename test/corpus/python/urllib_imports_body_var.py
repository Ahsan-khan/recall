# Case: urllib_imports_body_var
# Tests: `import urllib.error` before `import urllib.request` (both bind the same urllib package),
# and a JSON body built into a local name before the request: `body = json.dumps({...}).encode()`
# then `data=body`, and `payload = json.dumps({...})` then `data=payload.encode("utf-8")`.
# Expected: both requests are read like an inline json.dumps body. The image request's prompt is
# a module constant; the chat request has a literal system message and the parameter `text`.
import json
import urllib.error
import urllib.request

LOGO_PROMPT = "A bold orange fox, flat vector, no text."


def make_logo():
    body = json.dumps({"model": "gpt-image-1", "prompt": LOGO_PROMPT, "n": 1}).encode()
    req = urllib.request.Request("https://api.openai.com/v1/images/generations", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def summarize(text):
    payload = json.dumps({
        "model": "gpt-5",
        "messages": [
            {"role": "system", "content": "Summarize in two sentences."},
            {"role": "user", "content": text},
        ],
    })
    req = urllib.request.Request("https://api.openai.com/v1/chat/completions", data=payload.encode("utf-8"), method="POST")
    return urllib.request.urlopen(req)
