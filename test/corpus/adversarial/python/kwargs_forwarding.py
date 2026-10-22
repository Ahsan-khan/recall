# Case: kwargs_forwarding (adversarial)
# Tests: prompt arguments passed with **: a local dict of request parameters splatted into the SDK
# call; a module dict of non-prompt settings splatted next to explicit prompt keywords; and a
# wrapper that forwards **kwargs, called once with system= among its kwargs and once without.
# Expected: the program sends exactly these keyword arguments, so each prompt slot is read from
# the dict literal or from the wrapper call's keywords. The second wrapper call sends no system
# prompt, so it has only the messages part. Every wrapper call is readable, so adv_kw_forward's own
# call site is dropped. Leaving out the system part of the first wrapper call would hide text the
# model receives.
from anthropic import Anthropic

client = Anthropic()

SETTINGS = {"model": "claude-sonnet-4-5", "max_tokens": 512}


def adv_kw_direct(question):
    params = {
        "model": "claude-sonnet-4-5",
        "max_tokens": 512,
        "system": "You are a librarian.",
        "messages": [{"role": "user", "content": question}],
    }
    return client.messages.create(**params)


def adv_kw_mixed(question):
    return client.messages.create(
        **SETTINGS,
        system="You are a chef.",
        messages=[{"role": "user", "content": "Recipe idea: " + question}],
    )


def adv_kw_forward(messages, **kwargs):
    return client.messages.create(model="claude-haiku-4-5", max_tokens=256, messages=messages, **kwargs)


adv_kw_forward([{"role": "user", "content": "Plan a picnic."}], system="You are a planner.")
adv_kw_forward([{"role": "user", "content": "Name a color."}], temperature=0.2)
