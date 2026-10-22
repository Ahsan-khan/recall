# Case: jinja_templates (adversarial)
# Tests: template engines: a jinja2 Template rendered with values, an Environment template loaded
# by name, string.Template.substitute, a LangChain template with template_format="jinja2", and a
# LangChain f-string template whose text holds {{ braces }}.
# Expected: Jinja and string.Template output is built at runtime, so those pieces are dynamic
# (never the raw template text). The jinja2 LangChain template is dynamic too (catalog: jinja2
# templates are marked dynamic). In the default f-string format "{{ braces }}" is an escaped
# brace pair, so the model receives "{ braces }", and {topic} is a template variable.
import string

from anthropic import Anthropic
from jinja2 import Environment, FileSystemLoader, Template
from langchain_core.prompts import PromptTemplate

client = Anthropic()

SYSTEM_TEMPLATE = Template("You are {{ persona }}.{% if strict %} Be strict.{% endif %}")
env = Environment(loader=FileSystemLoader("templates"))


def adv_jinja_reply(persona, strict, question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=500,
        system=SYSTEM_TEMPLATE.render(persona=persona, strict=strict),
        messages=[
            {"role": "user", "content": env.get_template("question.j2").render(q=question)},
            {"role": "user", "content": string.Template("Hello $name, welcome.").substitute(name=persona)},
        ],
    )


JINJA_PROMPT = PromptTemplate.from_template("Summarise {{ doc }} in {{ n }} bullets.", template_format="jinja2")
BRACES_PROMPT = PromptTemplate.from_template("Keep {{ braces }} and fill {topic}.")
