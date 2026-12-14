import hmac
from datetime import UTC, datetime

import pytest

from creditferry import WebhookSignatureError, stripe, webhooks


def test_checkout_metadata_preserves_amount_and_scope():
    assert stripe.checkout_metadata("wal_maya", amount=2**63 - 1) == {
        "creditferry_wallet_id": "wal_maya",
        "creditferry_amount": "9223372036854775807",
    }
    assert stripe.checkout_metadata(
        "wal_maya",
        amount=15_000_000,
        workspace_id="ws_shared",
        connection_id="conn_example",
        expires_at=datetime(2030, 3, 1, tzinfo=UTC),
    ) == {
        "creditferry_wallet_id": "wal_maya",
        "creditferry_amount": "15000000",
        "creditferry_workspace_id": "ws_shared",
        "creditferry_connection_id": "conn_example",
        "creditferry_expires_at": "2030-03-01T00:00:00+00:00",
    }
    with pytest.raises(ValueError, match="UTC offset"):
        stripe.checkout_metadata("wal_maya", amount=100, expires_at=datetime(2030, 3, 1))
    return


@pytest.mark.parametrize("amount", (0, -1, 2**63, True, 1.5))
def test_checkout_metadata_rejects_invalid_amount(amount):
    with pytest.raises(ValueError, match="positive signed 64-bit integer"):
        stripe.checkout_metadata("wal_maya", amount=amount)
    return


def test_checkout_metadata_can_leave_the_amount_to_the_product_mapping():
    assert stripe.checkout_metadata("wal_maya") == {"creditferry_wallet_id": "wal_maya"}
    assert stripe.checkout_metadata("wal_maya", price_id="price_pack") == {
        "creditferry_wallet_id": "wal_maya",
        "creditferry_price_id": "price_pack",
    }
    with pytest.raises(ValueError, match="either"):
        stripe.checkout_metadata("wal_maya", price_id="price_pack", amount=10)
    with pytest.raises(ValueError, match="Stripe Price ID"):
        stripe.checkout_metadata("wal_maya", price_id="prod_pack")
    return


def test_verify_notification_uses_raw_body_and_rejects_tampering_and_stale_requests(monkeypatch):
    timestamp = 1_800_000_000
    monkeypatch.setattr(webhooks, "time", lambda: timestamp + 1)
    body = b'{"id":"evt_123","type":"credits.granted","workspace_id":"ws_shared","amount":100}'
    secret = "test-signing-secret"
    signature = hmac.digest(secret.encode(), f"{timestamp}.".encode() + body, "sha256").hex()
    header = f"t={timestamp},v1={'0' * 64},v1={signature}"
    event = webhooks.verify(body, header, secret=secret)
    assert (event.id, event.type, event.workspace_id) == ("evt_123", "credits.granted", "ws_shared")
    assert event.model_dump()["amount"] == 100

    with pytest.raises(WebhookSignatureError, match="Invalid CreditFerry webhook signature"):
        webhooks.verify(body + b" ", header, secret=secret)
    with pytest.raises(WebhookSignatureError, match="Malformed"):
        webhooks.verify(body, f"t={timestamp},{header}", secret=secret)
    monkeypatch.setattr(webhooks, "time", lambda: timestamp + 301)
    with pytest.raises(WebhookSignatureError, match="outside the tolerance"):
        webhooks.verify(body, header, secret=secret)
    return
