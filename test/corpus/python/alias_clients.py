# Case: alias_clients
# Tests: import aliases (Anthropic as Claude, openai as oa), a call chained directly on a
# constructor (oa.OpenAI().chat.completions.create), an Azure client, and an OpenAI-compatible
# client with base_url.
# Expected: the method chains match on any receiver (SPEC 3), so all four calls are found with
# their literal messages; the client class or base_url does not change the API.
import openai as oa
from anthropic import Anthropic as Claude
from openai import AzureOpenAI

claude = Claude()
ping = claude.messages.create(
    model="claude-haiku-4-5",
    max_tokens=100,
    messages=[{"role": "user", "content": "Ping?"}],
)

pong = oa.OpenAI().chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Pong?"}],
)

azure = AzureOpenAI(api_version="2024-10-21")
hello_azure = azure.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Say hi from Azure."}],
)

groq = oa.OpenAI(base_url="https://api.groq.com/openai/v1")
hello_groq = groq.chat.completions.create(
    model="llama-3.3-70b-versatile",
    messages=[{"role": "user", "content": "Say hi from Groq."}],
)
