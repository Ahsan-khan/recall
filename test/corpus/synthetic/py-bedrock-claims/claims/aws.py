"""AWS clients, created once per process."""

import boto3

from claims.config import settings

bedrock = boto3.client("bedrock-runtime", region_name=settings.aws_region)
sqs = boto3.client("sqs", region_name=settings.aws_region)
s3 = boto3.client("s3", region_name=settings.aws_region)
