# CreditFerry Python SDK

Install the `creditferry` package using Python 3.12 or later:

```sh
pip install creditferry
```

Use a workspace API key from your backend. A key with `all` scope covers the calls in this example. See the [CreditFerry documentation](https://creditferry.dev/docs) to get started.

```python
from os import environ

from creditferry import CreditFerry


async def record_usage():
    async with CreditFerry(api_key=environ["CREDITFERRY_API_KEY"], base_url=environ["CREDITFERRY_BASE_URL"]) as sdk:
        wallet = await sdk.wallets.create(idempotency_key="wallet:customer_123", external_ref="customer_123")
        await sdk.wallets.grant(wallet.wallet_id, amount=10, idempotency_key="welcome:customer_123")
        await sdk.wallets.charge(wallet.wallet_id, amount=1, idempotency_key="usage:session_456")
        return await sdk.wallets.get_balance(wallet.wallet_id)
```

Reuse the same idempotency key and parameters when retrying a mutation. `CreditFerryError` exposes the HTTP `status_code` and the API error `code` when the response includes one. Network failures raise `httpx.RequestError`.

## Wallet ledger

Use `wallets.list_ledger_entries` to read the wallet's accounting entries. Entries are ordered newest first by `effective_at`. Filter by one or more entry types, by `event_id`, by a merchant's `external_ref`, or by an inclusive `effective_from` and exclusive `effective_to` with UTC offsets. One grant or charge can span several rows with the same `event_id`.

```python
page = await sdk.wallets.list_ledger_entries(
    wallet_id, entry_type=["CHARGE", "CHARGE_DEBT"], external_ref="session_456", limit=50
)
entries = page.data
if page.has_more:
    next_page = await sdk.wallets.list_ledger_entries(
        wallet_id,
        entry_type=["CHARGE", "CHARGE_DEBT"],
        external_ref="session_456",
        limit=50,
        cursor=page.next_cursor,
    )
```

## Caps and credit adjustments

Create a cap for a usage session and pass its ID on each charge for that session. Read the current cap with `sdk.caps.get(wallet_id, cap_id)`, or increase the limit with `sdk.caps.extend(wallet_id, cap_id, additional_limit=..., idempotency_key=...)`.

```python
cap = await sdk.caps.create(wallet_id, cap_limit=5, idempotency_key="cap:session_456")
charge = await sdk.wallets.charge(
    wallet_id,
    cap_id=cap.cap_id,
    amount=1,
    idempotency_key="usage:session_456:1",
)
```

Use `sdk.wallets.refund_charge(wallet_id, charge_id, idempotency_key=...)` to reverse a usage charge. Use `sdk.wallets.revoke_grant(wallet_id, grant_id, idempotency_key=...)` to revoke a grant.

## Stripe purchases

Choose the Price and credit amount on your backend. Use the CreditFerry helper to build the metadata and pass it to the Stripe SDK when creating Checkout. For a shared Stripe connection, also supply `workspace_id` to the helper. Pass `expires_at` with a UTC offset if credits from a one-time purchase should expire.

```python
metadata = sdk.stripe.checkout_metadata(
    wallet_id,
    amount=100,
    connection_id=stripe_connection_id,
)
session = stripe_client.v1.checkout.sessions.create(
    {
        "mode": "payment",
        "line_items": [{"price": stripe_price_id, "quantity": 1}],
        "metadata": metadata,
        "success_url": "https://example.com/checkout/success?session_id={CHECKOUT_SESSION_ID}",
        "cancel_url": "https://example.com/checkout",
    },
    options={"idempotency_key": merchant_order_id},
)
```

For a single mapped pack, replace `amount=100` with `price_id=stripe_price_id`. Use the same Price ID in the Checkout line item and the metadata. For multiple packs, pass the total credit amount. CreditFerry reads the signed event and needs only the webhook signing secret.

For subscription Checkout, use `mode="subscription"` and put the funding metadata in `subscription_data.metadata`. If the Price has a workspace product mapping, pass the wallet information there and leave out the amount. CreditFerry uses the service-period end from each paid invoice as the credit expiry.

Poll only while the status is `pending`. When `status == "failed"`, Stripe collected payment and CreditFerry could not issue credits. Stop polling and review the payment ID and `reason`, such as `missing_credit_metadata` or `unmapped_price`. Do not charge the customer again.

To check fulfillment, call `sdk.purchases.get_status(wallet_id, connection_id=stripe_connection_id, payment_id=payment_id)`. Use the Checkout Session's PaymentIntent ID for a top-up or the invoice ID for a subscription payment. Use the CreditFerry connection that received the payment. `granted` includes the committed grant ID and amount. A request made before CreditFerry records fulfillment can return `pending`.

## Apple purchases

Pass `apple_connection_id` to `sdk.wallets.create` to get a binding with the new wallet, or call `sdk.apple.bind_wallet(wallet_id, connection_id=connection_id)` for an existing wallet. Use the connection for the purchase's environment. Save the returned `app_account_token` and pass it to your iOS app for StoreKit. CreditFerry grants credits for the mapped Apple product when the verified purchase arrives. [Apple integration guide](https://creditferry.dev/docs?provider=apple#payment-providers)

After purchase, call `sdk.purchases.get_status(wallet_id, connection_id=connection_id, transaction_id=transaction_id)`. A `granted` response includes the committed grant ID and credited amount. `pending` means there is no grant associated with this wallet and transaction yet. The SDK also exposes `refunded` and `expired` when applicable.

## Google Play purchases

Send `Purchase.getPurchaseToken()` from your Android app to your backend after checkout. Use the wallet's Google Play connection to check fulfillment.

```python
purchase = await sdk.purchases.get_status(
    wallet_id, connection_id=google_play_connection_id, purchase_token=purchase_token
)
```

`pending` means CreditFerry has no committed grant for the lookup yet. `granted` includes the grant ID, original credit amount, and subscription period expiry when applicable. `refunded` reports a full void recorded for that grant. Read the wallet balance for currently spendable credits.

A subscription token looks up the latest recorded paid period. Pass `order_id` to check a specific payment, including a renewal. When you supply both fields, they must refer to the same purchase. [Google Play Billing purchase reference](https://developer.android.com/reference/com/android/billingclient/api/Purchase#getPurchaseToken())

## Apple and Google Play purchase funding

If your existing integration uses explicit purchase funding, submit the credit amount from your backend. Keep using
the Apple wallet binding. On Android, call
`sdk.google_play.bind_wallet(wallet_id, connection_id=...)` and pass its `obfuscated_account_id` to Play Billing.

```python
await sdk.purchases.set_funding(
    wallet_id,
    connection_id=connection_id,
    purchase_reference=purchase_reference,
    amount=100,
)
```

Use the Apple transaction ID for a one-time purchase, Apple's original transaction ID for a subscription, or the
Google Play purchase token. The subscription keeps the funding choice on renewal and uses the paid period end for expiry.
For a one-time purchase, the choice sets the total credits for that purchase. Retrying the same selection is safe.
The response confirms that the selection was saved. The webhook worker verifies the purchase, matches the wallet,
and grants credits once.

## CreditFerry notification verification

Call `sdk.webhooks.verify(raw_body, signature, secret=endpoint_signing_secret)` with the raw request bytes and the `CreditFerry-Signature` header. It authenticates the payload and returns an event with its `id`, `type`, and `workspace_id`. Use the event ID to deduplicate deliveries. The Python verifier supports signed fixtures while outbound delivery and endpoint configuration are being built. See the [CreditFerry documentation](https://creditferry.dev/docs).

### Recovering a failed grant

For Stripe, Apple and Google Play, stop polling when the purchase status is `failed`. Inspect `reason` and keep the original purchase reference. For `unmapped_price`, `unmapped_product` or `unmapped_subscription_plan`, open **Connections > Events**, add the missing mapping, then select **Retry grant** (Indie or higher) before the deadline shown. Look up the same purchase after processing. Do not ask the customer to buy again.
