"""Counts labels per week. No AI here."""

from collections import Counter


def count_labels(rows):
    return Counter(r["label"] for r in rows)
