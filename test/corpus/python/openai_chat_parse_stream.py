# Case: openai_chat_parse_stream
# Tests: chat.completions.parse (beta and current namespaces) and chat.completions.stream
# used as a context manager.
# Expected: SPEC 3 lists .parse and .stream as the same chat completions API, so all three
# calls are found with their literal messages.
from openai import OpenAI
from pydantic import BaseModel

client = OpenAI()


class CalendarEvent(BaseModel):
    name: str
    date: str


event = client.beta.chat.completions.parse(
    model="gpt-4o-2024-08-06",
    messages=[
        {"role": "system", "content": "Extract the event information."},
        {"role": "user", "content": "Alice and Bob are going to a science fair on Friday."},
    ],
    response_format=CalendarEvent,
)

event_again = client.chat.completions.parse(
    model="gpt-4o-2024-08-06",
    messages=[{"role": "user", "content": "Dinner with Sam next Tuesday."}],
    response_format=CalendarEvent,
)

with client.chat.completions.stream(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Count from one to five."}],
) as stream:
    for chunk in stream:
        pass
