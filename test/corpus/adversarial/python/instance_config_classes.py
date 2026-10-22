# Case: instance_config_classes (adversarial)
# Tests: prompt text kept on config objects built with a keyword argument: a frozen dataclass, a
# NamedTuple, a dataclass whose decorator is imported under another name, a frozen dataclass whose
# __post_init__ changes the field with object.__setattr__, an attrs class, and a pydantic model
# whose field_validator changes the value.
# Expected (CPython 3.12 for the stdlib classes): each object holds the value its constructor
# stored. The plain frozen dataclass and the aliased dataclass store the keyword as given, so they
# are exact. The other objects' values are made by code SPEC 5 does not follow (NamedTuple and
# attrs constructors, __post_init__, a validator), so they are dynamic. Every class default
# ("... default.") would be wrong, and so would "Frozen custom." and "Model custom.".
import dataclasses
from dataclasses import dataclass as dc
from typing import NamedTuple

import attrs
from anthropic import Anthropic
from pydantic import BaseModel, field_validator

client = Anthropic()


class AdvTupleConfig(NamedTuple):
    system: str = "Tuple default."


@dc
class AdvAliasConfig:
    system: str = "Alias default."


@dataclasses.dataclass(frozen=True)
class AdvFrozenConfig:
    system: str = "Frozen default."

    def __post_init__(self):
        object.__setattr__(self, "system", self.system + " Always cite sources.")


@dataclasses.dataclass(frozen=True)
class AdvPlainFrozen:
    system: str = "Plain frozen default."


@attrs.define
class AdvAttrsConfig:
    system: str = "Attrs default."


class AdvModelConfig(BaseModel):
    system: str = "Model default."

    @field_validator("system")
    @classmethod
    def adv_add_rule(cls, value):
        return value + " Never share secrets."


TUPLE_CFG = AdvTupleConfig(system="Tuple custom.")
ALIAS_CFG = AdvAliasConfig(system="Alias custom.")
FROZEN_CFG = AdvFrozenConfig(system="Frozen custom.")
PLAIN_FROZEN_CFG = AdvPlainFrozen(system="Plain frozen custom.")
ATTRS_CFG = AdvAttrsConfig(system="Attrs custom.")
MODEL_CFG = AdvModelConfig(system="Model custom.")


def adv_config_check(question):
    return client.messages.create(
        model="claude-haiku-4-5",
        max_tokens=200,
        system=PLAIN_FROZEN_CFG.system,
        messages=[
            {"role": "user", "content": TUPLE_CFG.system},
            {"role": "user", "content": ALIAS_CFG.system},
            {"role": "user", "content": FROZEN_CFG.system},
            {"role": "user", "content": ATTRS_CFG.system},
            {"role": "user", "content": MODEL_CFG.system},
            {"role": "user", "content": question},
        ],
    )
