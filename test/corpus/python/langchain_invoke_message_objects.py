# Case: langchain_invoke_message_objects
# Tests: a chat model's .invoke() given a list of SystemMessage / HumanMessage objects.
# Expected: the invoke call reads each message object as one part (SPEC 3: message class
# instances in a messages list). The message constructors sit inside invoke's argument, so they
# are pieces of that one call, not call sites of their own: exactly one call is listed.
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage

model = ChatAnthropic(model="claude-sonnet-4-5")

result = model.invoke(
    [
        SystemMessage(content="Translate the user's text into German."),
        HumanMessage(content="Good morning, how are you?"),
    ]
)
