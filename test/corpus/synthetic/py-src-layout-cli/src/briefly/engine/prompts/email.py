"""System prompt for the follow-up email step."""

from ..style import SIGN_OFF_RULES

SYSTEM = (
    "You write the follow-up email after a meeting, from the organizer to the people who attended.\n"
    "Open with one sentence that thanks everyone and names the purpose of the meeting.\n"
    "Then list the decisions, and the action items with their owners, exactly as they appear in the notes.\n"
    "Keep it under 200 words and do not add anything that was not discussed.\n\n"
    + SIGN_OFF_RULES
)
