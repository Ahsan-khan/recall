"""The question-answering chains: rewrite a follow-up, then answer from the docs."""

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate, PromptTemplate
from langchain_openai import ChatOpenAI

from docsqa.config import settings
from docsqa.prompts.answer import ANSWER_HUMAN, ANSWER_SYSTEM, CONDENSE_QUESTION
from docsqa.prompts.review import GLOSSARY_SYSTEM
from docsqa.store import format_docs, retriever

llm = ChatOpenAI(model=settings.answer_model, temperature=0)

answer_prompt = ChatPromptTemplate.from_messages(
    [
        ("system", ANSWER_SYSTEM),
        ("human", ANSWER_HUMAN),
    ]
)
answer_chain = answer_prompt | llm | StrOutputParser()

condense_prompt = PromptTemplate.from_template(CONDENSE_QUESTION)
condense_chain = condense_prompt | llm | StrOutputParser()


def answer_question(question: str, chat_history: str = "") -> dict:
    """Answers one developer question. Follow-ups are rewritten into standalone questions first."""
    standalone = question
    if chat_history:
        standalone = condense_chain.invoke({"chat_history": chat_history, "question": question})
    docs = retriever.invoke(standalone)
    answer = answer_chain.invoke({"context": format_docs(docs), "question": standalone})
    return {
        "answer": answer,
        "question": standalone,
        "sources": [doc.metadata.get("url", "") for doc in docs],
    }


def explain_term(term: str) -> str:
    """Writes a short glossary entry for one term."""
    reply = llm.invoke(
        [
            SystemMessage(content=GLOSSARY_SYSTEM),
            HumanMessage(content=f'Write the glossary entry for the term "{term}". Start with the term in bold.'),
        ]
    )
    return str(reply.content).strip()
