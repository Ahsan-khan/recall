"""The state the report workflow passes from step to step."""

from __future__ import annotations

from typing import TypedDict

from briefhound.models import Critique, LibraryFinding, ResearchNote, ResearchPlan, Source


class ReportState(TypedDict, total=False):
    report_id: str
    workspace_id: str
    question: str
    audience: str
    plan: ResearchPlan
    findings: list[LibraryFinding]
    sources: list[Source]
    notes: list[ResearchNote]
    draft: str
    critique: Critique
    revision: int
    summary: str
