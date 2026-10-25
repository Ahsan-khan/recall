# Case: request_nonprompt_field
# Tests: a nonprompt request option may change without changing the system or messages.
# Expected: both prompt fields retain their original exact text through **request.
import anthropic

client = anthropic.Anthropic()

def ask(flag):
    request = dict(system="Be clear.", messages=[{"role": "user", "content": "Hello."}])
    if flag:
        request["thinking"] = {"type": "adaptive"}
    return client.messages.create(**request)
