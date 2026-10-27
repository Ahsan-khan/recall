"""Hands claims to the adjusters' review queue (SQS) and stores uploaded forms (S3)."""

import json
from datetime import datetime, timezone

from claims.aws import s3, sqs
from claims.config import settings


def enqueue_review(claim_id: str, priority: str = "normal") -> str:
    response = sqs.send_message(
        QueueUrl=settings.review_queue_url,
        MessageBody=json.dumps(
            {"claim_id": claim_id, "priority": priority, "queued_at": datetime.now(timezone.utc).isoformat()}
        ),
        MessageAttributes={"priority": {"DataType": "String", "StringValue": priority}},
    )
    return response["MessageId"]


def store_form(claim_id: str, filename: str, data: bytes) -> str:
    key = f"forms/{claim_id}/{filename}"
    s3.put_object(Bucket=settings.forms_bucket, Key=key, Body=data, ServerSideEncryption="aws:kms")
    return key
