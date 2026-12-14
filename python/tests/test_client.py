import json
from datetime import UTC, datetime
from uuid import UUID

import httpx
import pytest

from creditferry import CreditFerry, CreditFerryError

pytestmark = pytest.mark.asyncio


async def test_set_purchase_funding_sends_google_reference_in_the_body():
    def handle(request):
        assert request.method == "PUT"
        assert request.url.path == "/v1/wallets/wal_example/purchase-funding/conn_example"
        assert json.loads(request.content) == {
            "purchase_reference": "play-token",
            "amount": 100_000_000,
        }
        return httpx.Response(
            200,
            json={
                "code": 0,
                "message": "ok",
                "data": {
                    "amount": 100_000_000,
                },
            },
        )

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        selection = await sdk.purchases.set_funding(
            "wal_example", connection_id="conn_example", purchase_reference="play-token", amount=100_000_000
        )
        assert selection.amount == 100_000_000
    return


async def test_create_wallet_and_read_apple_purchase_status():
    token = UUID("c1493743-1c7b-4de3-ad3e-22bb8bd4b7b9")
    calls = []

    def handle(request):
        calls.append((request.method, request.url.path))
        assert request.headers["Authorization"] == "Bearer test-key"
        if request.method == "POST":
            assert request.headers["Idempotency-Key"] == "wallet:maya"
            assert json.loads(request.content)["apple_connection_id"] == "conn_example"
            data = {
                "wallet_id": "wal_maya",
                "external_ref": "maya",
                "replayed": False,
                "apple_binding": {"connection_id": "conn_example", "app_account_token": str(token)},
            }
        else:
            assert "Idempotency-Key" not in request.headers
            data = {"transaction_id": "123", "status": "granted", "grant_id": "grant_123", "amount": 8_000_000}
        return httpx.Response(200, json={"code": 0, "message": "ok", "data": data})

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        wallet = await sdk.wallets.create(
            external_ref="maya", idempotency_key="wallet:maya", apple_connection_id="conn_example"
        )
        assert wallet.apple_binding.app_account_token == token
        status = await sdk.purchases.get_status(wallet.wallet_id, connection_id="conn_example", transaction_id="123")
        assert (status.status, status.grant_id, status.amount) == ("granted", "grant_123", 8_000_000)
    assert calls == [("POST", "/v1/wallets"), ("GET", "/v1/wallets/wal_maya/purchases/apple/conn_example/123")]
    return


async def test_list_wallet_ledger_entries_preserves_filters_between_pages():
    effective_at = datetime(2030, 1, 10, tzinfo=UTC)
    effective_to = datetime(2030, 1, 11, tzinfo=UTC)
    cursors = []

    def handle(request):
        assert request.method == "GET" and request.url.path == "/v1/wallets/wal_maya/ledger"
        assert request.headers["Authorization"] == "Bearer test-key"
        assert "Idempotency-Key" not in request.headers
        params = request.url.params
        assert params.get_list("entry_type") == ["CHARGE", "CHARGE_DEBT"]
        assert params["external_ref"] == "session_456" and params["event_id"] == "ch_123"
        assert params["effective_from"] == effective_at.isoformat()
        assert params["effective_to"] == effective_to.isoformat()
        assert params["limit"] == "1"
        cursor = params.get("cursor")
        cursors.append(cursor)
        entry = {
            "entry_id": 42 if cursor is None else 41,
            "event_id": "ch_123",
            "entry_type": "CHARGE_DEBT" if cursor is None else "CHARGE",
            "delta": -5 if cursor is None else -20,
            "bucket_id": None if cursor is None else "bkt_123",
            "bucket_expires_at": None,
            "effective_at": effective_at.isoformat(),
            "recorded_at": effective_at.isoformat(),
            "external_ref": "session_456",
            "reason_code": None,
        }
        page = {"data": [entry], "has_more": cursor is None, "next_cursor": "42" if cursor is None else None}
        return httpx.Response(200, json={"code": 0, "message": "ok", "data": page})

    filters = {
        "entry_type": ["CHARGE", "CHARGE_DEBT"],
        "external_ref": "session_456",
        "event_id": "ch_123",
        "effective_from": effective_at,
        "effective_to": effective_to,
        "limit": 1,
    }
    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        page = await sdk.wallets.list_ledger_entries("wal_maya", **filters)
        assert page.has_more and page.next_cursor == "42"
        [entry] = page.data
        assert (entry.entry_id, entry.delta, entry.effective_at) == (42, -5, effective_at)
        last = await sdk.wallets.list_ledger_entries("wal_maya", cursor=page.next_cursor, **filters)
        assert not last.has_more and last.next_cursor is None
        assert [entry.entry_id for entry in last.data] == [41]
    assert cursors == [None, "42"]
    return


@pytest.mark.parametrize("status_code", [200, 409])
async def test_raises_api_error_for_nonzero_code(status_code):
    def handle(_request):
        return httpx.Response(status_code, json={"code": 1103, "message": "Key reused", "data": None})

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        with pytest.raises(CreditFerryError, match="Key reused") as exc:
            await sdk.wallets.create(idempotency_key="wallet:maya")
        assert (exc.value.status_code, exc.value.code) == (status_code, 1103)
    return


@pytest.mark.parametrize(("reference", "reason"), [
    ({"payment_id": "pi_paid"}, "missing_credit_metadata"),
    ({"transaction_id": "123"}, "unmapped_product"),
    ({"order_id": "GPA.1"}, "unmapped_subscription_plan"),
])
async def test_purchase_reports_failed_grant_reason(reference, reason):
    def handle(request):
        return httpx.Response(
            200,
            json={
                "code": 0,
                "message": "ok",
                "data": {
                    **reference,
                    "expires_at": None,
                    "status": "failed",
                    "reason": reason,
                    "grant_id": None,
                    "amount": None,
                },
            },
        )

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        result = await sdk.purchases.get_status("wal_maya", connection_id="conn_example", **reference)
        assert (result.status, result.reason) == ("failed", reason)
        assert result.grant_id is None and result.amount is None
    return


@pytest.mark.parametrize("payment_id", ("pi_top_up", "in_renewal"))
async def test_get_stripe_purchase_status(payment_id):
    def handle(request):
        assert request.method == "GET"
        assert request.url.path == f"/v1/wallets/wal_maya/purchases/stripe/conn_example/{payment_id}"
        return httpx.Response(
            200,
            json={
                "code": 0,
                "message": "ok",
                "data": {"payment_id": payment_id, "status": "granted", "grant_id": "gnt_123", "amount": 100},
            },
        )

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        result = await sdk.purchases.get_status("wal_maya", connection_id="conn_example", payment_id=payment_id)
        assert (result.payment_id, result.status, result.grant_id, result.amount) == (
            payment_id,
            "granted",
            "gnt_123",
            100,
        )
        with pytest.raises(ValueError, match="Supply one"):
            await sdk.purchases.get_status(
                "wal_maya", connection_id="conn_example", transaction_id="123", payment_id=payment_id
            )
    return


@pytest.mark.parametrize("reference", [{"purchase_token": "opaque/token"}, {"order_id": "GPA.order..0"}])
async def test_get_google_play_purchase_status(reference):
    def handle(request):
        assert request.method == "POST"
        assert request.url.path == "/v1/wallets/wal_maya/purchases/google-play/conn_example"
        assert not request.url.query
        assert json.loads(request.content) == {"purchase_token": None, "order_id": None, **reference}
        return httpx.Response(
            200,
            json={
                "code": 0,
                "message": "ok",
                "data": {
                    "order_id": "GPA.order..0",
                    "status": "granted",
                    "grant_id": "gnt_123",
                    "amount": 100,
                    "expires_at": "2030-01-01T00:00:00Z",
                },
            },
        )

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        result = await sdk.purchases.get_status("wal_maya", connection_id="conn_example", **reference)
        assert (result.order_id, result.status, result.grant_id, result.amount) == (
            "GPA.order..0",
            "granted",
            "gnt_123",
            100,
        )
        assert result.expires_at == datetime(2030, 1, 1, tzinfo=UTC)
        with pytest.raises(ValueError, match="Supply one"):
            await sdk.purchases.get_status("wal_maya", connection_id="conn_example", payment_id="pi_123", **reference)
    return


async def test_cap_and_credit_adjustment_requests():
    cap = {
        "cap_id": "cap_123",
        "wallet_id": "wal_maya",
        "cap_limit": 100,
        "spent": 0,
        "cap_remaining": 100,
        "cap_reached": False,
    }
    balance = {"available": 0, "debt": 0, "net_available": 0, "replayed": False}
    expected_requests = [
        (
            "POST",
            "/caps",
            "create",
            {"cap_limit": 100, "external_ref": "session", "metadata": None},
            {**cap, "replayed": False},
        ),
        ("GET", "/caps/cap_123", None, None, cap),
        (
            "POST",
            "/caps/cap_123/extend",
            "extend",
            {"additional_limit": 20},
            {**cap, "cap_limit": 120, "cap_remaining": 120, "replayed": True},
        ),
        (
            "POST",
            "/charges/ch_123/refund",
            "refund",
            {"debt_refund_ttl": "permanent", "external_ref": None},
            {
                **balance,
                "refund_id": "rf_123",
                "original_charge_id": "ch_123",
                "refunded": 1,
                "expired": 0,
                "debt_repaid": 0,
                "new_bucket_id": None,
            },
        ),
        (
            "POST",
            "/grants/gnt_123/revoke",
            "revoke",
            {"external_ref": "cancelled"},
            {
                **balance,
                "revoke_id": "rv_123",
                "original_grant_id": "gnt_123",
                "revoked": 10,
                "expired_forgiven": 0,
                "debt_accrued": 0,
            },
        ),
    ]
    requests = iter(expected_requests)

    def handle(request):
        method, path, key, body, data = next(requests)
        assert (request.method, request.url.path) == (method, f"/v1/wallets/wal_maya{path}")
        assert request.headers.get("Idempotency-Key") == key
        assert (json.loads(request.content) if request.content else None) == body
        return httpx.Response(200, json={"code": 0, "message": "ok", "data": data})

    async with CreditFerry(
        api_key="test-key", base_url="https://test.example", transport=httpx.MockTransport(handle)
    ) as sdk:
        created = await sdk.caps.create(
            "wal_maya", cap_limit=100, idempotency_key="create", external_ref="session"
        )
        stored = await sdk.caps.get("wal_maya", created.cap_id)
        assert stored.cap_limit == 100
        extended = await sdk.caps.extend(
            "wal_maya", stored.cap_id, additional_limit=20, idempotency_key="extend"
        )
        assert extended.cap_limit == 120 and extended.replayed
        refund = await sdk.wallets.refund_charge(
            "wal_maya", "ch_123", idempotency_key="refund", debt_refund_ttl="permanent"
        )
        assert refund.refunded == 1
        revoke = await sdk.wallets.revoke_grant(
            "wal_maya", "gnt_123", idempotency_key="revoke", external_ref="cancelled"
        )
        assert revoke.revoked == 10
    assert next(requests, None) is None
    return
