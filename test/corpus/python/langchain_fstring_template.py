# Case: langchain_fstring_template
# Tests: a LangChain template written as a Python f-string, mixing a Python placeholder {LANGUAGE}
# with a LangChain variable written as {{question}}.
# Expected: {LANGUAGE} is an f-string placeholder (always a placeholder, SPEC 5). "{{question}}"
# decodes to the runtime text "{question}", which LangChain then treats as a template variable,
# so it is a template-var placeholder with expr "question". Both render as {{...}}. The part is
# a user message (ChatPromptTemplate.from_template holds one human message).
from langchain_core.prompts import ChatPromptTemplate

LANGUAGE = "Spanish"

translate_prompt = ChatPromptTemplate.from_template(f"Answer in {LANGUAGE}: {{question}}")
