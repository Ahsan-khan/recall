# Case: langchain_from_messages
# Tests: ChatPromptTemplate.from_messages with (role, text) tuples that hold LangChain {vars}.
# Expected: each tuple is one part (SPEC 3, shape "messages"). Corpus conventions: the slot is
# arg0[i].content; the LangChain roles "human" and "ai" become "user" and "assistant" (what the
# model receives). The {labels} and {ticket} variables are template-var placeholders (SPEC 2).
from langchain_core.prompts import ChatPromptTemplate

prompt = ChatPromptTemplate.from_messages(
    [
        ("system", "You classify support tickets into {labels}."),
        ("human", "Ticket: {ticket}"),
        ("ai", "Label:"),
    ]
)
