from types import SimpleNamespace

from app.schemas import TicketFields
from app.workflows.triage.classify import FALLBACK, classify_ticket
from app.workflows.triage.extract import extract_ticket_fields
from tests.fakes import chat_reply


async def test_classify_ticket_reads_the_json_answer(ticket, fake_openai):
    fake_openai.chat.completions.create.return_value = chat_reply(
        '{"urgency": "urgent", "category": "payroll", "confidence": 0.93,'
        ' "reason": "Pay run stuck in Processing; 12 employees unpaid."}'
    )

    result = await classify_ticket(ticket)

    assert (result.urgency, result.category) == ("urgent", "payroll")
    sent = fake_openai.chat.completions.create.await_args.kwargs
    assert sent["response_format"] == {"type": "json_object"}
    assert "Subject: Payroll stuck in Processing" in sent["messages"][1]["content"]


async def test_classify_ticket_falls_back_when_the_answer_is_not_json(ticket, fake_openai):
    fake_openai.chat.completions.create.return_value = chat_reply("I think this one is urgent.")

    result = await classify_ticket(ticket)

    assert result == FALLBACK


async def test_extract_ticket_fields_returns_the_parsed_model(ticket, fake_openai):
    parsed = TicketFields(plan="Team", employees_affected=12)
    fake_openai.responses.parse.return_value = SimpleNamespace(output_parsed=parsed)

    fields = await extract_ticket_fields(ticket)

    assert fields == parsed
    sent = fake_openai.responses.parse.await_args.kwargs
    assert sent["text_format"] is TicketFields
    assert [item["role"] for item in sent["input"]] == ["developer", "user"]
