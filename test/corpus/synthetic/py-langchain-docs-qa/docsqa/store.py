"""The docs vector store: Parcelo's API reference, split into sections."""

from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_openai import OpenAIEmbeddings

from docsqa.config import settings

embeddings = OpenAIEmbeddings(model=settings.embedding_model)
vectorstore = Chroma(
    collection_name="parcelo-docs",
    embedding_function=embeddings,
    persist_directory=settings.chroma_dir,
)
retriever = vectorstore.as_retriever(search_kwargs={"k": 4})


def format_docs(docs: list[Document]) -> str:
    """Joins retrieved sections into one context block, each headed by its page title."""
    return "\n\n".join(f"## {d.metadata.get('title', 'Untitled')}\n{d.page_content}" for d in docs)


def add_pages(pages: list[dict]) -> int:
    """Adds crawled doc pages to the store. Each page has a title, a url and a body."""
    docs = [
        Document(page_content=page["body"], metadata={"title": page["title"], "url": page["url"]})
        for page in pages
        if page.get("body")
    ]
    vectorstore.add_documents(docs)
    return len(docs)


def search(question: str) -> list[Document]:
    """The sections that best match a question (used by the admin search box)."""
    return retriever.invoke(question)
