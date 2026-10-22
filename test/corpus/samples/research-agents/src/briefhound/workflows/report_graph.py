"""The report workflow: plan, search the library, take notes, draft, critique, revise, summarize.

Each step is a LangGraph node. The critic sends the draft back for revision until no blocking
problem is left or the revision budget (settings.max_revisions) runs out.
"""

from __future__ import annotations

import logging

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.output_parsers import StrOutputParser
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph

from briefhound.features.summary import summarize_report
from briefhound.models import Critique, Report, ResearchNotes, ResearchPlan, Source
from briefhound.prompts.report import (
    CRITIC_PROMPT,
    PLANNER_PROMPT,
    RESEARCHER_PROMPT,
    REVISION_REQUEST,
    WRITER_PROMPT,
    WRITER_RULES,
    WRITER_SYSTEM,
)
from briefhound.retrieval import library
from briefhound.settings import settings
from briefhound.storage import get_store
from briefhound.workflows.state import ReportState

logger = logging.getLogger(__name__)

planner_model = ChatAnthropic(model=settings.planner_model, temperature=0, max_tokens=2048)
notes_model = ChatAnthropic(model=settings.notes_model, temperature=0, max_tokens=2048)
writer_model = ChatAnthropic(model=settings.writer_model, temperature=0.4, max_tokens=8192)
critic_model = ChatOpenAI(model=settings.critic_model, temperature=0)  # a second opinion from another lab

plan_chain = PLANNER_PROMPT | planner_model.with_structured_output(ResearchPlan)
notes_chain = RESEARCHER_PROMPT | notes_model.with_structured_output(ResearchNotes)
draft_chain = WRITER_PROMPT | writer_model | StrOutputParser()
critique_chain = CRITIC_PROMPT | critic_model.with_structured_output(Critique)


def _source_list(sources: list[Source]) -> str:
    return "\n".join(f"{source.marker} {source.title}" for source in sources)


def plan_research(state: ReportState) -> dict:
    """Step 1: break the question into sub-questions and an outline."""
    plan = plan_chain.invoke({"question": state["question"], "audience": state["audience"]})
    return {"plan": plan, "revision": 0}


def search_library(state: ReportState) -> dict:
    """Step 2: answer each sub-question from our own documents, and number the files used."""
    findings = [library.search(sub_question) for sub_question in state["plan"].sub_questions]
    files = sorted({name for finding in findings for name in finding.files})
    sources = [Source(marker=f"[S{i}]", title=name, path=name) for i, name in enumerate(files, start=1)]
    return {"findings": findings, "sources": sources}


def take_notes(state: ReportState) -> dict:
    """Step 3: turn each library answer into short notes tagged with source markers."""
    markers = {source.path: source.marker for source in state["sources"]}
    notes = []
    for finding in state["findings"]:
        tagged_files = ", ".join(f"{markers[name]} {name}" for name in finding.files)
        excerpts = f"{finding.answer}\n(Files: {tagged_files})"
        result = notes_chain.invoke({"sub_question": finding.sub_question, "excerpts": excerpts})
        notes.extend(result.notes)
    return {"notes": notes}


def write_draft(state: ReportState) -> dict:
    """Step 4: write the first full draft."""
    draft = draft_chain.invoke(
        {
            "question": state["question"],
            "audience": state["audience"],
            "outline": "\n".join(f"- {s.heading}: {s.covers}" for s in state["plan"].outline),
            "notes": "\n".join(f"- {note.text} {note.source_marker}" for note in state["notes"]),
            "sources": _source_list(state["sources"]),
        }
    )
    return {"draft": draft}


def critique_draft(state: ReportState) -> dict:
    """Step 5: a model from another lab reviews the draft against the rubric."""
    critique = critique_chain.invoke(
        {"question": state["question"], "sources": _source_list(state["sources"]), "draft": state["draft"]}
    )
    return {"critique": critique}


def revise_draft(state: ReportState) -> dict:
    """Step 6: the writer fixes what the critic found, seeing its own draft as its earlier turn."""
    feedback = state["critique"].as_markdown()
    messages = [SystemMessage(content=WRITER_SYSTEM + "\n" + WRITER_RULES)]
    messages.append(HumanMessage(content=f"Research question: {state['question']}\nAudience: {state['audience']}"))
    messages.append(AIMessage(content=state["draft"]))
    messages.append(HumanMessage(content=REVISION_REQUEST.format(feedback=feedback)))
    revised = writer_model.invoke(messages)
    return {"draft": revised.content, "revision": state["revision"] + 1}


def write_summary(state: ReportState) -> dict:
    """Step 7: the executive summary that opens the finished report."""
    summary = summarize_report(state["draft"], state["workspace_id"])
    return {"summary": summary}


def route_after_critique(state: ReportState) -> str:
    """Back to revision while blocking problems remain and the revision budget lasts."""
    critique = state["critique"]
    blocking = any(problem.severity == "blocking" for problem in critique.problems)
    if critique.verdict == "ready" or not blocking or state["revision"] >= settings.max_revisions:
        return "summarize"
    return "revise"


builder = StateGraph(ReportState)
builder.add_node("plan", plan_research)
builder.add_node("search", search_library)
builder.add_node("notes", take_notes)
builder.add_node("draft", write_draft)
builder.add_node("critique", critique_draft)
builder.add_node("revise", revise_draft)
builder.add_node("summarize", write_summary)
builder.add_edge(START, "plan")
builder.add_edge("plan", "search")
builder.add_edge("search", "notes")
builder.add_edge("notes", "draft")
builder.add_edge("draft", "critique")
builder.add_conditional_edges("critique", route_after_critique, {"revise": "revise", "summarize": "summarize"})
builder.add_edge("revise", "critique")
builder.add_edge("summarize", END)
report_graph = builder.compile()


def run_report(report_id: str, question: str, audience: str, workspace_id: str) -> Report:
    """Runs the whole workflow for one queued report and saves the result."""
    store = get_store()
    store.set_status(report_id, "running")
    try:
        final = report_graph.invoke(
            {"report_id": report_id, "workspace_id": workspace_id, "question": question, "audience": audience},
            config={"recursion_limit": 40},
        )
    except Exception:
        logger.exception("report %s failed", report_id)
        store.set_status(report_id, "failed")
        raise
    report = Report(
        id=report_id,
        workspace_id=workspace_id,
        question=question,
        audience=audience,
        status="done",
        markdown=final["draft"],
        summary=final["summary"],
    )
    store.save_report(report)
    return report
