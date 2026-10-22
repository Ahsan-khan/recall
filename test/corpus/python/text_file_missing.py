# Case: text_file_missing
# Tests: prompt text read from files the scanner cannot locate: open() of a literal path that
# does not exist in the project, and Path(...).read_text() where the folder is a parameter.
# Expected: SPEC 5: when the path does not resolve to an existing project file, the read is
# dynamic ("read from a file Recall can't locate"), with the whole read expression as expr.
# No text segment remains, so the status is unresolved.
from pathlib import Path

from anthropic import Anthropic

client = Anthropic()


def answer_from_prompt_files(prompt_dir, question):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=300,
        system=open("prompts/does_not_exist_corpus.txt").read(),
        messages=[{"role": "user", "content": Path(prompt_dir, "user.md").read_text() + question}],
    )
