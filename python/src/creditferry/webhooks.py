import hmac
from time import time

from pydantic import ValidationError

from .models import Notification


class WebhookSignatureError(ValueError):
    """The notification is missing a valid, recent CreditFerry signature."""


def verify(body: bytes, signature: str | None, *, secret: str, tolerance_seconds: int = 300) -> Notification:
    """Verify the CreditFerry-Signature header against the exact request bytes, then parse the event."""
    if not secret:
        raise ValueError("A CreditFerry webhook signing secret is required.")
    if type(tolerance_seconds) is not int or tolerance_seconds < 0:
        raise ValueError("tolerance_seconds must be a nonnegative integer.")
    if not signature:
        raise WebhookSignatureError("Missing CreditFerry-Signature header.")

    fields = [part.strip().partition("=") for part in signature.split(",")]
    timestamps = [value for name, separator, value in fields if name == "t" and separator]
    signatures = [value for name, separator, value in fields if name == "v1" and separator]
    if len(timestamps) != 1 or not signatures:
        raise WebhookSignatureError("Malformed CreditFerry-Signature header.")
    timestamp = timestamps[0]
    if not 1 <= len(timestamp) <= 20 or not timestamp.isascii() or not timestamp.isdecimal():
        raise WebhookSignatureError("Invalid CreditFerry webhook timestamp.")
    if abs(int(time()) - int(timestamp)) > tolerance_seconds:
        raise WebhookSignatureError("CreditFerry webhook timestamp is outside the tolerance.")

    expected = hmac.digest(secret.encode("utf-8"), timestamp.encode("ascii") + b"." + body, "sha256").hex()
    if not any(len(value) == 64 and value.isascii() and hmac.compare_digest(expected, value) for value in signatures):
        raise WebhookSignatureError("Invalid CreditFerry webhook signature.")
    try:
        return Notification.model_validate_json(body)
    except ValidationError:
        raise ValueError("Invalid CreditFerry notification payload.") from None
