from datetime import datetime
from re import fullmatch


def _metadata_id(value: str) -> str:
    if not isinstance(value, str) or not 1 <= len(value) <= 255 or "\0" in value:
        raise ValueError("Stripe funding identifiers must contain 1 to 255 characters.")
    return value


def checkout_metadata(
    wallet_id: str,
    *,
    amount: int | None = None,
    price_id: str | None = None,
    workspace_id: str | None = None,
    connection_id: str | None = None,
    expires_at: datetime | None = None,
) -> dict[str, str]:
    """Send a total amount or one mapped Price. Subscription invoices can supply their own Prices."""
    metadata = {"creditferry_wallet_id": _metadata_id(wallet_id)}
    if price_id is not None:
        if amount is not None:
            raise ValueError("Choose either amount or price_id.")
        if not fullmatch(r"price_[A-Za-z0-9]{1,249}", _metadata_id(price_id)):
            raise ValueError("Expected a Stripe Price ID beginning with price_.")
        metadata["creditferry_price_id"] = price_id
    if amount is not None:
        if type(amount) is not int or not 0 < amount <= 2**63 - 1:
            raise ValueError("amount must be a positive signed 64-bit integer.")
        metadata["creditferry_amount"] = str(amount)
    if workspace_id is not None:
        metadata["creditferry_workspace_id"] = _metadata_id(workspace_id)
    if connection_id is not None:
        metadata["creditferry_connection_id"] = _metadata_id(connection_id)
    if expires_at is not None:
        if amount is None and price_id is None:
            raise ValueError("Supply a credit amount or price_id when setting expires_at.")
        if expires_at.utcoffset() is None:
            raise ValueError("expires_at must include a UTC offset.")
        metadata["creditferry_expires_at"] = expires_at.isoformat()
    return metadata
