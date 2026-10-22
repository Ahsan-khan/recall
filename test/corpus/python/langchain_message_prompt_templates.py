# Case: langchain_message_prompt_templates
# Tests: SystemMessagePromptTemplate.from_template and HumanMessagePromptTemplate.from_template.
# Expected: each is one call site with one part (role system / user, slot arg0). They are
# templates, so {domain} and {concept} are template-var placeholders.
from langchain_core.prompts import HumanMessagePromptTemplate, SystemMessagePromptTemplate

system_template = SystemMessagePromptTemplate.from_template("You are an expert in {domain}.")
human_template = HumanMessagePromptTemplate.from_template("Explain {concept} simply.")
