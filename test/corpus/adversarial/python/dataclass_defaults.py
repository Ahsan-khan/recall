# Case: dataclass_defaults (adversarial)
# Tests: prompt text kept as dataclass field defaults and as a pydantic-settings field default:
# the dataclass class attribute, an instance built with a different value for one field, and a
# settings object whose field the environment can set.
# Expected: @dataclass leaves each plain default on the class, so AdvAgentConfig.system is
# "You are a data analyst." (SPEC 5 ClassName.X). CUSTOM.style is set by the constructor's keyword
# (the generated __init__ only stores it; no __post_init__), so it is "Answer in bullet points.";
# the class default "Answer in one paragraph." would be wrong. BaseSettings reads SYSTEM_PROMPT
# from the environment, so settings.system_prompt is dynamic.
from dataclasses import dataclass

from anthropic import Anthropic
from pydantic_settings import BaseSettings

client = Anthropic()


@dataclass
class AdvAgentConfig:
    system: str = "You are a data analyst."
    style: str = "Answer in one paragraph."


class AdvSettings(BaseSettings):
    system_prompt: str = "You are a default bot."


CUSTOM = AdvAgentConfig(style="Answer in bullet points.")
settings = AdvSettings()


def adv_analyze(question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=600,
        system=AdvAgentConfig.system,
        messages=[{"role": "user", "content": question + "\n" + CUSTOM.style}],
    )


def adv_settings_reply(question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=600,
        system=settings.system_prompt,
        messages=[{"role": "user", "content": question}],
    )
