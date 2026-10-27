# Northwind Support Desk

The ticket webhook behind Northwind Appliances' help desk. It runs on Azure OpenAI.

For each new ticket it:

1. sorts the ticket into a category;
2. drafts a first reply for an agent to check (urgent tickets get the escalation tone);
3. for urgent tickets, writes a hand-off note for the second-line engineers.

## Running

```
pip install -r requirements.txt
export AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com AZURE_OPENAI_API_KEY=...
uvicorn desk.api:app
python -m desk.cli self-test
```
