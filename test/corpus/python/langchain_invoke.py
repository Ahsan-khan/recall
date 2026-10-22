# Case: langchain_invoke
# Tests: a chat model's .invoke() with a string and with a list of (role, text) tuples, where the
# receivers come from ChatOpenAI and init_chat_model in the same file; plus an .invoke() on a
# plain object that is not a chat model.
# Expected: SPEC 3 matches .invoke only on receivers built from ChatOpenAI / ChatAnthropic /
# ChatGoogleGenerativeAI / init_chat_model in the same file, so workflow.invoke(...) is not a
# call. A string argument is one user part (slot arg0); tuples give one part each.
from langchain.chat_models import init_chat_model
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(model="gpt-4o-mini", temperature=0)
claude = init_chat_model("anthropic:claude-sonnet-4-5")

answer = llm.invoke("What is the boiling point of water at sea level?")

reply = claude.invoke(
    [
        ("system", "You are a pirate. Answer like one."),
        ("human", "Where is the treasure?"),
    ]
)


class Workflow:
    def invoke(self, payload):
        return payload


workflow = Workflow()
workflow.invoke("Summarise the quarterly report.")
