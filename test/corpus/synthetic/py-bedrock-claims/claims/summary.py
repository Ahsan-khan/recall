"""The adjuster's one-page summary, written by Claude through Bedrock InvokeModel."""

import json

from claims import db
from claims.aws import bedrock
from claims.config import settings
from claims.prompts import ADJUSTER_SYSTEM


def write_adjuster_summary(claim_id: str) -> str:
    claim = db.get_claim(claim_id)
    fields = db.get_fields(claim_id)
    response = bedrock.invoke_model(
        modelId=settings.summary_model_id,
        contentType="application/json",
        accept="application/json",
        body=json.dumps(
            {
                "anthropic_version": "bedrock-2023-05-31",
                "max_tokens": 900,
                "system": ADJUSTER_SYSTEM,
                "messages": [
                    {
                        "role": "user",
                        "content": f"Claim {claim.claim_id}, policy {claim.policy_number}.\n\n"
                        f"Fields read from the form:\n{json.dumps(fields, indent=2)}\n\n"
                        f"Claimant's description:\n{claim.description}",
                    }
                ],
            }
        ),
    )
    payload = json.loads(response["body"].read())
    return payload["content"][0]["text"]
