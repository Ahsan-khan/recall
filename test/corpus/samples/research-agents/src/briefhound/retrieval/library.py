"""Search over the team's own documents (data/library) with LlamaIndex.

The index is built with `briefhound index` and saved under settings.index_dir; every search
loads it from there.
"""

from __future__ import annotations

from functools import lru_cache

from llama_index.core import (
    PromptTemplate,
    Settings as LlamaSettings,
    SimpleDirectoryReader,
    StorageContext,
    VectorStoreIndex,
    load_index_from_storage,
)
from llama_index.core.base.base_query_engine import BaseQueryEngine
from llama_index.embeddings.openai import OpenAIEmbedding
from llama_index.llms.anthropic import Anthropic

from briefhound.models import LibraryFinding
from briefhound.settings import settings

LlamaSettings.llm = Anthropic(model=settings.library_model, temperature=0.0, max_tokens=1024)
LlamaSettings.embed_model = OpenAIEmbedding(model=settings.embedding_model)

# Replaces LlamaIndex's default question-answering prompt: we want file names on every fact,
# and a fixed reply when the library has nothing, so the notes step can tell gaps from answers.
LIBRARY_QA_PROMPT = PromptTemplate(
    "You answer questions for Briefhound's research desk from excerpts of our own document library.\n"
    "Each excerpt starts with the name of the file it came from.\n"
    "---------------------\n"
    "{context_str}\n"
    "---------------------\n"
    "Answer the question using only the excerpts above, not prior knowledge.\n"
    "- After each fact, name the file it came from in parentheses.\n"
    "- If the excerpts do not contain the answer, reply exactly: Not in the library.\n"
    "Question: {query_str}\n"
    "Answer: "
)


def build_index() -> VectorStoreIndex:
    """Reads every document in the library folder and saves a fresh vector index."""
    reader = SimpleDirectoryReader(str(settings.library_dir), recursive=True, filename_as_id=True)
    index = VectorStoreIndex.from_documents(reader.load_data(), show_progress=True)
    index.storage_context.persist(persist_dir=str(settings.index_dir))
    return index


@lru_cache(maxsize=1)
def query_engine() -> BaseQueryEngine:
    """The query engine every search uses, loaded from the saved index on first use."""
    storage = StorageContext.from_defaults(persist_dir=str(settings.index_dir))
    index = load_index_from_storage(storage)
    return index.as_query_engine(
        similarity_top_k=settings.library_top_k,
        text_qa_template=LIBRARY_QA_PROMPT,
        response_mode="compact",
    )


def search(sub_question: str) -> LibraryFinding:
    """Answers one sub-question from the library and lists the files the answer used."""
    response = query_engine().query(sub_question)
    files = sorted({node.metadata.get("file_name", "unknown") for node in response.source_nodes})
    return LibraryFinding(sub_question=sub_question, answer=str(response), files=files)
