"""Builds and loads the handbook index."""

import sys
from pathlib import Path

from llama_index.core import Settings, SimpleDirectoryReader, StorageContext, VectorStoreIndex, load_index_from_storage
from llama_index.embeddings.openai import OpenAIEmbedding
from llama_index.llms.openai import OpenAI

from pagekeeper.config import ANSWER_MODEL, STORAGE_DIR

Settings.llm = OpenAI(model=ANSWER_MODEL, temperature=0.1)
Settings.embed_model = OpenAIEmbedding(model="text-embedding-3-small")
Settings.chunk_size = 512


def build_index(handbook_dir: str) -> VectorStoreIndex:
    """Reads every Markdown page of the handbook and saves the index to disk."""
    documents = SimpleDirectoryReader(handbook_dir, required_exts=[".md"], recursive=True).load_data()
    index = VectorStoreIndex.from_documents(documents)
    index.storage_context.persist(persist_dir=STORAGE_DIR)
    return index


def load_index() -> VectorStoreIndex:
    """Loads the saved index. Run build_index first."""
    if not Path(STORAGE_DIR).exists():
        raise RuntimeError(f"No index in {STORAGE_DIR}. Run: python -m pagekeeper.index handbook/")
    storage_context = StorageContext.from_defaults(persist_dir=STORAGE_DIR)
    return load_index_from_storage(storage_context)


if __name__ == "__main__":
    build_index(sys.argv[1] if len(sys.argv) > 1 else "handbook")
