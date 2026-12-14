from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class AppleBinding(BaseModel):
    connection_id: str
    app_account_token: UUID


class GooglePlayBinding(BaseModel):
    connection_id: str
    obfuscated_account_id: UUID


class WalletCreation(BaseModel):
    wallet_id: str
    external_ref: str | None
    replayed: bool
    apple_binding: AppleBinding | None = None


class BalanceAmounts(BaseModel):
    available: int
    debt: int
    net_available: int


class WalletBalance(BalanceAmounts):
    wallet_id: str
    below_threshold: bool
    as_of: datetime


class LedgerEntry(BaseModel):
    entry_id: int
    event_id: str
    entry_type: str
    bucket_id: str | None
    bucket_expires_at: datetime | None
    delta: int
    effective_at: datetime
    recorded_at: datetime
    external_ref: str | None
    reason_code: str | None


class LedgerPage(BaseModel):
    data: list[LedgerEntry]
    has_more: bool
    next_cursor: str | None


class Grant(BalanceAmounts):
    grant_id: str
    granted: int
    debt_repaid: int
    bucket_id: str | None
    replayed: bool


class Refund(BalanceAmounts):
    refund_id: str
    original_charge_id: str
    refunded: int
    expired: int
    debt_repaid: int
    new_bucket_id: str | None
    replayed: bool


class Revoke(BalanceAmounts):
    revoke_id: str
    original_grant_id: str
    revoked: int
    expired_forgiven: int
    debt_accrued: int
    replayed: bool


class BucketDebit(BaseModel):
    bucket_id: str
    amount: int
    expires_at: datetime | None


class Debit(BalanceAmounts):
    bucket_debits: tuple[BucketDebit, ...]
    debt_accrued: int


class Cap(BaseModel):
    cap_id: str
    wallet_id: str
    cap_limit: int
    spent: int
    cap_remaining: int
    cap_reached: bool


class CapMutation(Cap):
    replayed: bool


class Charge(BaseModel):
    charge_id: str
    charged: int
    debit: Debit
    below_threshold: bool
    replayed: bool
    cap: Cap | None = None


class PurchaseFunding(BaseModel):
    amount: int


class PurchaseStatus(BaseModel):
    transaction_id: str
    status: Literal["pending", "failed", "granted", "refunded", "expired"]
    reason: str | None = None
    grant_id: str | None
    amount: int | None


class StripePurchaseStatus(BaseModel):
    payment_id: str
    status: Literal["pending", "failed", "granted", "refunded", "disputed", "expired"]
    reason: str | None = None
    grant_id: str | None
    amount: int | None


class GooglePlayPurchaseStatus(BaseModel):
    status: Literal["pending", "failed", "granted", "refunded"]
    reason: str | None = None
    order_id: str | None
    grant_id: str | None
    amount: int | None
    expires_at: datetime | None


class Notification(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1)
    type: str = Field(min_length=1)
    workspace_id: str = Field(min_length=1)
