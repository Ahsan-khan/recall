# Case: langchain_messages
# Tests: SystemMessage, HumanMessage and AIMessage, with content= and positionally.
# Expected: the list holding them is not passed to any AI call, so each message is a call site of
# its own (SPEC 3). Roles: system, user, assistant. A message is not a template, so the braces in
# "{name}: {score}" are plain text, not placeholders.
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

history = [
    SystemMessage(content="You are a cooking assistant."),
    HumanMessage("How long do I boil an egg? Use the format {name}: {score}"),
    AIMessage(content="About nine minutes for hard-boiled."),
]
