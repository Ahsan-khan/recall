# Case: openai_realtime_events
# Tests: Realtime API events written as dict literals: a session.update event (assigned to a
# name) and a response.create event (inline), sent over a plain websocket.
# Expected: SPEC 3 matches any dict literal with "type": "session.update" (slot
# session.instructions) or "type": "response.create" (slot response.instructions). The "line"
# is where the dict literal starts. The websocket URL contains api.openai.com, but
# create_connection is not a requests/httpx/aiohttp post, so it is not an HTTP call.
import json

import websocket

ws = websocket.create_connection("wss://api.openai.com/v1/realtime?model=gpt-realtime")

session_event = {
    "type": "session.update",
    "session": {
        "type": "realtime",
        "instructions": "You are a calm voice assistant for a bank.",
    },
}
ws.send(json.dumps(session_event))

ws.send(json.dumps({"type": "response.create", "response": {"instructions": "Greet the caller by saying hello."}}))
