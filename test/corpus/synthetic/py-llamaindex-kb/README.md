# Pagekeeper

Pagekeeper answers Fernhill staff questions from the company handbook (leave, expenses, equipment, security and benefits).

- `POST /ask`: one question, one answer with the handbook sections it used.
- `POST /chat`: a conversation that remembers the last few turns.
- `POST /chat/reset`: start over.

`pagekeeper/titles.py` suggests titles and tags for new handbook pages. The handbook editor (a separate app) imports it.

## Building the index

```sh
pip install -r requirements.txt
export OPENAI_API_KEY=...
python -m pagekeeper.index handbook/   # reads the Markdown handbook and saves the index in storage/
uvicorn pagekeeper.server:app
```
