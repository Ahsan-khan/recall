"""One-shot questions: a query engine with our own answer and refine templates."""

from llama_index.core import PromptTemplate
from llama_index.core.llms import ChatMessage, MessageRole
from llama_index.core.prompts import ChatPromptTemplate

from pagekeeper.index import load_index
from pagekeeper.prompts import QA_TEMPLATE_STR, REFINE_SYSTEM, REFINE_USER

qa_template = PromptTemplate(QA_TEMPLATE_STR)

refine_template = ChatPromptTemplate(
    message_templates=[
        ChatMessage(role=MessageRole.SYSTEM, content=REFINE_SYSTEM),
        ChatMessage(role=MessageRole.USER, content=REFINE_USER),
    ]
)

index = load_index()
query_engine = index.as_query_engine(
    text_qa_template=qa_template,
    refine_template=refine_template,
    similarity_top_k=4,
)


def ask_handbook(question: str) -> dict:
    """Answers one question and lists the handbook pages it used."""
    response = query_engine.query(question)
    sources = sorted({node.metadata.get("file_name", "") for node in response.source_nodes})
    return {"answer": str(response), "sources": sources}
