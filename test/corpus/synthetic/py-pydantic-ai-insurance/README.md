# Claimwise

Claimwise helps the claims team of a home and contents insurer.

- **Assess a claim** (`POST /claims/{claim_id}/assess`): a Pydantic AI agent reads the customer's description, checks it against the policy and recommends fast-track payment, a human adjuster, or a request for more information.
- **Read claim forms** (`claimwise/extraction.py`): Instructor turns OCR'd claim forms into structured fields. The OCR worker, which lives in another repo, imports these functions.
- **Weekly digest** (`claimwise/jobs.py`): a second agent summarises the week's claims for the team every Monday.

## Running it

```sh
pip install -r requirements.txt
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=...
uvicorn claimwise.routes:app
python -m claimwise.jobs   # the weekly digest
```
