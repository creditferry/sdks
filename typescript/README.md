# CreditFerry TypeScript / Node.js SDK

Zero-dependency TypeScript SDK for the CreditFerry credit wallet API (Node.js 20+, Bun, Deno, and Web `fetch` runtimes).

## Install

```bash
npm install creditferry
```

## Quickstart

```ts
import { CreditFerry } from "creditferry";

const sdk = new CreditFerry({
  apiKey: process.env.CREDITFERRY_API_KEY!,
  baseUrl: process.env.CREDITFERRY_BASE_URL!,
});

const wallet = await sdk.wallets.create({
  idempotencyKey: "wallet:customer_123",
  externalRef: "customer_123",
});

const grant = await sdk.wallets.grant(wallet.walletId, {
  amount: 10,
  idempotencyKey: "welcome:customer_123",
});

const charge = await sdk.wallets.charge(wallet.walletId, {
  amount: 2,
  idempotencyKey: "charge:task_123",
});

const balance = await sdk.wallets.getBalance(wallet.walletId);
console.log(balance.available); // 8
```

Reuse the same `idempotencyKey` and inputs when retrying a write. API errors throw `CreditFerryError` with `statusCode` and `code`.

## Caps, Refunds, Revocations & Ledger

```ts
// Session spending cap
const cap = await sdk.caps.create(wallet.walletId, {
  capLimit: 6,
  idempotencyKey: "cap:session_123",
  externalRef: "session_123",
});

const intervalCharge = await sdk.wallets.charge(wallet.walletId, {
  amount: 2,
  capId: cap.capId,
  idempotencyKey: "charge:session_123:1",
  externalRef: "session_123",
});

if (intervalCharge.belowThreshold || intervalCharge.cap?.capReached) {
  // Stop scheduling further usage
}

// Refund a usage charge or revoke a grant
await sdk.wallets.refundCharge(wallet.walletId, charge.chargeId, {
  idempotencyKey: `refund:${charge.chargeId}`,
});

await sdk.wallets.revokeGrant(wallet.walletId, grant.grantId, {
  idempotencyKey: `revoke:${grant.grantId}`,
});

// Cursor-paginated wallet ledger
const page = await sdk.wallets.listLedgerEntries(wallet.walletId, {
  entryType: ["CHARGE", "CHARGE_DEBT"],
  externalRef: "session_123",
  limit: 50,
});
```

## Payment Providers

### Stripe

Set `amount` to the total credits for the order. For a single mapped pack, you can replace `amount: 100` with `priceId: stripePriceId`. Use the same Price ID in the Checkout line item and the metadata. For mapped subscriptions, put the wallet metadata in `subscription_data.metadata` and let CreditFerry read the Price from each paid invoice.

```ts
const metadata = sdk.stripe.checkoutMetadata(wallet.walletId, {
  amount: 100,
  connectionId: stripeConnectionId,
});

// Pass `metadata` to Stripe Checkout Session creation, then check fulfillment:
const purchase = await sdk.purchases.getStatus(wallet.walletId, {
  connectionId: stripeConnectionId,
  paymentId: paymentIntentId,
});
if (purchase.status === "failed") {
  console.error("Credit grant failed", purchase.paymentId, purchase.reason);
}
```

Poll only while the status is `pending`. A `failed` grant means Stripe collected payment and CreditFerry could not issue credits. Review the payment ID and `reason` before taking further action.

### Apple App Store

```ts
const binding = await sdk.apple.bindWallet(wallet.walletId, {
  connectionId: appleConnectionId,
});
// Pass binding.appAccountToken to StoreKit, then check fulfillment:
const purchase = await sdk.purchases.getStatus(wallet.walletId, {
  connectionId: appleConnectionId,
  transactionId,
});
```

### Google Play

```ts
const binding = await sdk.googlePlay.bindWallet(wallet.walletId, {
  connectionId: googlePlayConnectionId,
});
// Pass binding.obfuscatedAccountId to Play Billing, then check fulfillment:
const purchase = await sdk.purchases.getStatus(wallet.walletId, {
  connectionId: googlePlayConnectionId,
  purchaseToken,
});
```

## Notification Verification

```ts
const event = sdk.webhooks.verify(rawBody, request.headers.get("creditferry-signature"), {
  secret: endpointSigningSecret,
});
```

### Recovering a failed grant

For Stripe, Apple and Google Play, stop polling when the purchase status is `failed`. Inspect `reason` and keep the original purchase reference. For `unmapped_price`, `unmapped_product` or `unmapped_subscription_plan`, open **Connections > Events**, add the missing mapping, then select **Retry grant** (Indie or higher) before the deadline shown. Look up the same purchase after processing. Do not ask the customer to buy again.
