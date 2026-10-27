"""Payment reminders by SMS (Twilio)."""

import os

from twilio.rest import Client

sms = Client(os.environ["TWILIO_ACCOUNT_SID"], os.environ["TWILIO_AUTH_TOKEN"])


def text_payment_reminder(phone: str, invoice_number: str, amount_due: str) -> str:
    message = sms.messages.create(
        to=phone,
        from_=os.environ["TWILIO_FROM_NUMBER"],
        body=f"Tidewater: invoice {invoice_number} ({amount_due}) is overdue. Pay at https://pay.tidewater.example/{invoice_number}",
    )
    return message.sid
