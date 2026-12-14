from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from types import TracebackType
from typing import Literal, overload
from urllib.parse import quote

import httpx
from pydantic import BaseModel, JsonValue, StrictInt, ValidationError

from . import stripe, webhooks
from .models import (
    AppleBinding,
    Cap,
    CapMutation,
    Charge,
    GooglePlayBinding,
    GooglePlayPurchaseStatus,
    Grant,
    LedgerPage,
    PurchaseFunding,
    PurchaseStatus,
    Refund,
    Revoke,
    StripePurchaseStatus,
    WalletBalance,
    WalletCreation,
)


class CreditFerryError(Exception):
    """An API error or an invalid response from the server."""

    def __init__(self, message: str, *, status_code: int, code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        return


class _Envelope(BaseModel):
    code: StrictInt
    message: str
    data: JsonValue = None


def _segment(value: str) -> str:
    if not value or value in {".", ".."} or "/" in value:
        raise ValueError("An identifier must be a nonempty URL path segment.")
    return quote(value, safe="")


class CreditFerry:
    """An async CreditFerry API client for one workspace key."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        timeout: float = 10,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._http = httpx.AsyncClient(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=timeout,
            transport=transport,
        )
        self.wallets = Wallets(self)
        self.caps = Caps(self)
        self.apple = Apple(self)
        self.google_play = GooglePlay(self)
        self.stripe = stripe
        self.purchases = Purchases(self)
        self.webhooks = webhooks
        return

    async def __aenter__(self) -> CreditFerry:
        return self

    async def __aexit__(
        self, exc_type: type[BaseException] | None, exc: BaseException | None, traceback: TracebackType | None
    ) -> None:
        await self.aclose()
        return

    async def aclose(self) -> None:
        await self._http.aclose()
        return

    async def _request[T: BaseModel](
        self,
        method: str,
        path: str,
        result: type[T],
        *,
        body: dict[str, JsonValue] | None = None,
        params: httpx.QueryParams | dict[str, int] | None = None,
        idempotency_key: str | None = None,
    ) -> T:
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key is not None else None
        response = await self._http.request(method, path, json=body, params=params, headers=headers)
        try:
            envelope = _Envelope.model_validate_json(response.content)
        except ValidationError:
            raise CreditFerryError(
                "CreditFerry returned an invalid response.", status_code=response.status_code
            ) from None
        if not response.is_success or envelope.code:
            raise CreditFerryError(envelope.message, status_code=response.status_code, code=envelope.code)
        try:
            return result.model_validate(envelope.data)
        except ValidationError:
            raise CreditFerryError(
                "CreditFerry returned invalid response data.", status_code=response.status_code
            ) from None


class Wallets:
    def __init__(self, client: CreditFerry) -> None:
        self._client = client
        return

    async def create(
        self,
        *,
        idempotency_key: str,
        external_ref: str | None = None,
        metadata: dict[str, JsonValue] | None = None,
        apple_connection_id: str | None = None,
    ) -> WalletCreation:
        body: dict[str, JsonValue] = {"external_ref": external_ref, "metadata": metadata}
        if apple_connection_id is not None:
            body["apple_connection_id"] = apple_connection_id
        return await self._client._request(
            "POST",
            "v1/wallets",
            WalletCreation,
            idempotency_key=idempotency_key,
            body=body,
        )

    async def get_balance(self, wallet_id: str, *, stop_threshold: int = 0) -> WalletBalance:
        return await self._client._request(
            "GET",
            f"v1/wallets/{_segment(wallet_id)}/balance",
            WalletBalance,
            params={"stop_threshold": stop_threshold},
        )

    async def list_ledger_entries(
        self,
        wallet_id: str,
        *,
        limit: int = 50,
        cursor: str | None = None,
        entry_type: str | Sequence[str] | None = None,
        external_ref: str | None = None,
        event_id: str | None = None,
        effective_from: datetime | None = None,
        effective_to: datetime | None = None,
    ) -> LedgerPage:
        """Read one page of wallet entries ordered by descending accounting time."""
        entry_types = list(entry_type) if entry_type is not None and not isinstance(entry_type, str) else entry_type
        filters = {
            "limit": limit,
            "cursor": cursor,
            "entry_type": entry_types,
            "external_ref": external_ref,
            "event_id": event_id,
            "effective_from": effective_from.isoformat() if effective_from is not None else None,
            "effective_to": effective_to.isoformat() if effective_to is not None else None,
        }
        return await self._client._request(
            "GET",
            f"v1/wallets/{_segment(wallet_id)}/ledger",
            LedgerPage,
            params=httpx.QueryParams({key: value for key, value in filters.items() if value is not None}),
        )

    async def charge(
        self,
        wallet_id: str,
        *,
        amount: int,
        idempotency_key: str,
        allow_overdraft: bool = True,
        stop_threshold: int = 0,
        cap_id: str | None = None,
        external_ref: str | None = None,
        metadata: dict[str, JsonValue] | None = None,
    ) -> Charge:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/charges",
            Charge,
            idempotency_key=idempotency_key,
            body={
                "amount": amount,
                "allow_overdraft": allow_overdraft,
                "stop_threshold": stop_threshold,
                "cap_id": cap_id,
                "external_ref": external_ref,
                "metadata": metadata,
            },
        )

    async def grant(
        self,
        wallet_id: str,
        *,
        amount: int,
        idempotency_key: str,
        expires_at: datetime | None = None,
        external_ref: str | None = None,
        reject_if_in_debt: bool = False,
    ) -> Grant:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/grants",
            Grant,
            idempotency_key=idempotency_key,
            body={
                "amount": amount,
                "expires_at": expires_at.isoformat() if expires_at is not None else None,
                "external_ref": external_ref,
                "reject_if_in_debt": reject_if_in_debt,
            },
        )

    async def refund_charge(
        self,
        wallet_id: str,
        charge_id: str,
        *,
        idempotency_key: str,
        debt_refund_ttl: int | Literal["permanent"] | None = None,
        external_ref: str | None = None,
    ) -> Refund:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/charges/{_segment(charge_id)}/refund",
            Refund,
            body={"debt_refund_ttl": debt_refund_ttl, "external_ref": external_ref},
            idempotency_key=idempotency_key,
        )

    async def revoke_grant(
        self, wallet_id: str, grant_id: str, *, idempotency_key: str, external_ref: str | None = None
    ) -> Revoke:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/grants/{_segment(grant_id)}/revoke",
            Revoke,
            body={"external_ref": external_ref},
            idempotency_key=idempotency_key,
        )


class Caps:
    def __init__(self, client: CreditFerry) -> None:
        self._client = client
        return

    async def create(
        self,
        wallet_id: str,
        *,
        cap_limit: int,
        idempotency_key: str,
        external_ref: str | None = None,
        metadata: dict[str, JsonValue] | None = None,
    ) -> CapMutation:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/caps",
            CapMutation,
            body={"cap_limit": cap_limit, "external_ref": external_ref, "metadata": metadata},
            idempotency_key=idempotency_key,
        )

    async def get(self, wallet_id: str, cap_id: str) -> Cap:
        return await self._client._request("GET", f"v1/wallets/{_segment(wallet_id)}/caps/{_segment(cap_id)}", Cap)

    async def extend(
        self, wallet_id: str, cap_id: str, *, additional_limit: int, idempotency_key: str
    ) -> CapMutation:
        return await self._client._request(
            "POST",
            f"v1/wallets/{_segment(wallet_id)}/caps/{_segment(cap_id)}/extend",
            CapMutation,
            body={"additional_limit": additional_limit},
            idempotency_key=idempotency_key,
        )


class Apple:
    def __init__(self, client: CreditFerry) -> None:
        self._client = client
        return

    async def bind_wallet(self, wallet_id: str, *, connection_id: str) -> AppleBinding:
        return await self._client._request(
            "PUT", f"v1/wallets/{_segment(wallet_id)}/apple-bindings/{_segment(connection_id)}", AppleBinding
        )


class GooglePlay:
    def __init__(self, client: CreditFerry) -> None:
        self._client = client
        return

    async def bind_wallet(self, wallet_id: str, *, connection_id: str) -> GooglePlayBinding:
        return await self._client._request(
            "PUT", f"v1/wallets/{_segment(wallet_id)}/google-play-bindings/{_segment(connection_id)}", GooglePlayBinding
        )


class Purchases:
    def __init__(self, client: CreditFerry) -> None:
        self._client = client
        return

    async def set_funding(
        self,
        wallet_id: str,
        *,
        connection_id: str,
        purchase_reference: str,
        amount: int,
    ) -> PurchaseFunding:
        """Set the credit grant for an Apple transaction or a Google Play purchase token."""
        return await self._client._request(
            "PUT",
            f"v1/wallets/{_segment(wallet_id)}/purchase-funding/{_segment(connection_id)}",
            PurchaseFunding,
            body={"purchase_reference": purchase_reference, "amount": amount},
        )

    @overload
    async def get_status(self, wallet_id: str, *, connection_id: str, transaction_id: str) -> PurchaseStatus: ...

    @overload
    async def get_status(self, wallet_id: str, *, connection_id: str, payment_id: str) -> StripePurchaseStatus: ...

    @overload
    async def get_status(
        self, wallet_id: str, *, connection_id: str, purchase_token: str, order_id: str | None = None
    ) -> GooglePlayPurchaseStatus: ...

    @overload
    async def get_status(self, wallet_id: str, *, connection_id: str, order_id: str) -> GooglePlayPurchaseStatus: ...

    async def get_status(
        self,
        wallet_id: str,
        *,
        connection_id: str,
        transaction_id: str | None = None,
        payment_id: str | None = None,
        purchase_token: str | None = None,
        order_id: str | None = None,
    ) -> PurchaseStatus | StripePurchaseStatus | GooglePlayPurchaseStatus:
        """Check the grant for a provider purchase on this wallet and connection."""
        google_play = purchase_token is not None or order_id is not None
        if sum((transaction_id is not None, payment_id is not None, google_play)) != 1:
            raise ValueError(
                "Supply one provider's reference. Use transaction_id for Apple, payment_id for Stripe, "
                "or purchase_token or order_id for Google Play."
            )
        base = f"v1/wallets/{_segment(wallet_id)}/purchases"
        connection = _segment(connection_id)
        if transaction_id is not None:
            path = f"{base}/apple/{connection}/{_segment(transaction_id)}"
            return await self._client._request("GET", path, PurchaseStatus)
        if payment_id is not None:
            return await self._client._request(
                "GET", f"{base}/stripe/{connection}/{_segment(payment_id)}", StripePurchaseStatus
            )
        return await self._client._request(
            "POST",
            f"{base}/google-play/{connection}",
            GooglePlayPurchaseStatus,
            body={"purchase_token": purchase_token, "order_id": order_id},
        )
