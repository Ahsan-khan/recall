# ClaimDesk

Claims intake for Harbor Mutual's home and auto lines. An adjuster uploads the claim form, and
ClaimDesk:

1. reads the form and fills in the claim fields (Claude on Amazon Bedrock, Converse API);
2. writes a one-page summary for the adjuster (Claude on Bedrock, InvokeModel);
3. sweeps new claims every night for signals the investigations team should look at (Mistral);
4. drafts the decision letter once the adjuster has decided (Cohere).

Nothing is sent to a claimant automatically: letters are drafts an adjuster edits and sends.

## Run it

```
pip install -r requirements.txt
export AWS_REGION=us-east-1 MISTRAL_API_KEY=... CO_API_KEY=...
uvicorn claims.api:app
```

Tests: `pytest` (Bedrock is stubbed, nothing leaves the machine).
