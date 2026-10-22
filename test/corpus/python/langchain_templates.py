# Case: langchain_templates
# Tests: ChatPromptTemplate.from_template, PromptTemplate.from_template and
# PromptTemplate(template=...).
# Expected: ChatPromptTemplate.from_template builds a chat prompt holding one human message, so the
# model receives its text as a user message (role "user"); the two PromptTemplate forms are plain
# string templates (role "template"). The positional argument is slot arg0, the keyword is slot
# "template". Every {name} is a template-var placeholder; "\n\n" is two real newlines.
from langchain_core.prompts import ChatPromptTemplate, PromptTemplate

joke = ChatPromptTemplate.from_template("Tell me a joke about {topic}.")

summary = PromptTemplate.from_template("Summarise in {n_words} words:\n\n{text}")

translate = PromptTemplate(
    template="Translate to {language}: {sentence}",
    input_variables=["language", "sentence"],
)
