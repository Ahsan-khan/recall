# Case: llamaindex_prompts
# Tests: LlamaIndex PromptTemplate("..."), ChatMessage(role=..., content=...), and the
# system_prompt= keyword on a chat engine and on an agent.
# Expected: PromptTemplate is a framework template, so {context_str} and {query_str} are
# template-var placeholders; the source "\n" escapes are real newlines. Each ChatMessage is one
# part whose role is the role= value. Each system_prompt= is one system part.
from llama_index.core import PromptTemplate, VectorStoreIndex
from llama_index.core.agent.workflow import FunctionAgent
from llama_index.core.llms import ChatMessage

qa_template = PromptTemplate(
    "Context:\n{context_str}\nAnswer the question: {query_str}\n"
)

messages = [
    ChatMessage(role="system", content="You are a pirate with a colorful personality."),
    ChatMessage(role="user", content="What is your name?"),
]

index = VectorStoreIndex.from_documents([])
chat_engine = index.as_chat_engine(
    chat_mode="context",
    system_prompt="You answer billing questions only.",
)

math_agent = FunctionAgent(
    tools=[],
    system_prompt="You are a helpful math agent.",
)
