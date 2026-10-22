"""Data shapes shared by the API, the report workflow and storage."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

Audience = Literal["executive", "practitioner", "general"]
CitationStyle = Literal["apa", "mla", "chicago", "ieee"]
ReportStatus = Literal["queued", "running", "done", "failed"]


class User(BaseModel):
    id: str
    workspace_id: str


# --- Report workflow ----------------------------------------------------------------


class OutlineSection(BaseModel):
    heading: str
    covers: str = Field(description="One line on what this section covers.")


class ResearchPlan(BaseModel):
    """What the planner returns."""

    sub_questions: list[str] = Field(min_length=3, max_length=6)
    outline: list[OutlineSection]
    watch_outs: list[str] = Field(default_factory=list)


class LibraryFinding(BaseModel):
    """What the library search returned for one sub-question."""

    sub_question: str
    answer: str
    files: list[str]


class ResearchNote(BaseModel):
    text: str
    source_marker: str = Field(pattern=r"^\[S\d+\]$", description="The marker of the source, such as [S2].")


class ResearchNotes(BaseModel):
    notes: list[ResearchNote]


class Problem(BaseModel):
    section: str
    issue: str
    fix: str
    severity: Literal["blocking", "minor"]


class Critique(BaseModel):
    """The critic's review of one draft."""

    verdict: Literal["ready", "revise"]
    problems: list[Problem] = Field(default_factory=list)

    def as_markdown(self) -> str:
        """The problems as a checklist the writer can work through, blocking ones first."""
        if not self.problems:
            return "No problems found."
        ordered = sorted(self.problems, key=lambda problem: problem.severity != "blocking")
        return "\n".join(f"- [{p.severity}] {p.section}: {p.issue} Fix: {p.fix}" for p in ordered)


class Source(BaseModel):
    marker: str
    title: str
    path: str


class Report(BaseModel):
    id: str
    workspace_id: str
    question: str
    audience: Audience = "general"
    status: ReportStatus = "queued"
    markdown: str = ""
    summary: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


# --- API payloads -------------------------------------------------------------------


class ReportRequest(BaseModel):
    question: str = Field(min_length=10, max_length=500)
    audience: Audience = "general"


class ReportAccepted(BaseModel):
    report_id: str
    status: ReportStatus = "queued"


class TitleRequest(BaseModel):
    summary: str = Field(min_length=20, max_length=4000)


class TitleSuggestions(BaseModel):
    titles: list[str]


class CitationRequest(BaseModel):
    references: str = Field(min_length=5, max_length=20000)
    style: CitationStyle = "apa"


class FormattedReference(BaseModel):
    text: str = Field(description="The finished bibliography entry.")
    missing_fields: list[str] = Field(default_factory=list, description="Details the input did not give.")


class CitationResponse(BaseModel):
    entries: list[FormattedReference]


class LandscapeRequest(BaseModel):
    topic: str = Field(min_length=3, max_length=200)


class LandscapeBrief(BaseModel):
    topic: str
    markdown: str
