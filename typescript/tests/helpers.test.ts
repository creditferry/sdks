import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

import { stripe, webhooks, WebhookSignatureError } from "../dist/index.js";

describe("stripe.checkoutMetadata", () => {
  it("builds metadata with exact int64 amount and optional scope fields", () => {
    assert.deepEqual(stripe.checkoutMetadata("wal_maya", { amount: (1n << 63n) - 1n }), {
      creditferry_wallet_id: "wal_maya",
      creditferry_amount: "9223372036854775807",
    });

    assert.deepEqual(
      stripe.checkoutMetadata("wal_maya", {
        amount: 15_000_000,
        workspaceId: "ws_shared",
        connectionId: "conn_example",
        expiresAt: new Date("2030-03-01T00:00:00.000Z"),
      }),
      {
        creditferry_wallet_id: "wal_maya",
        creditferry_amount: "15000000",
        creditferry_workspace_id: "ws_shared",
        creditferry_connection_id: "conn_example",
        creditferry_expires_at: "2030-03-01T00:00:00.000Z",
      },
    );

    assert.deepEqual(stripe.checkoutMetadata("wal_maya"), {
      creditferry_wallet_id: "wal_maya",
    });
  });

  it("can send a single mapped Price instead of an explicit amount", () => {
    assert.deepEqual(stripe.checkoutMetadata("wal_maya", { priceId: "price_pack" }), {
      creditferry_wallet_id: "wal_maya",
      creditferry_price_id: "price_pack",
    });
    assert.throws(() => stripe.checkoutMetadata("wal_maya", { priceId: "price_pack", amount: 10 }), /either/);
    assert.throws(() => stripe.checkoutMetadata("wal_maya", { priceId: "prod_pack" }), /Stripe Price ID/);
  });

  it("rejects invalid amounts and naive timestamps", () => {
    for (const amount of [0, -1, 1.5, 1n << 63n]) {
      assert.throws(() => stripe.checkoutMetadata("wal_maya", { amount }), /positive signed 64-bit integer/);
    }
    assert.throws(
      () => stripe.checkoutMetadata("wal_maya", { amount: 100, expiresAt: "2030-03-01T00:00:00" }),
      /UTC offset/,
    );
    assert.throws(
      () => stripe.checkoutMetadata("wal_maya", { expiresAt: "2030-03-01T00:00:00Z" }),
      /Supply a credit amount/,
    );
  });
});

describe("webhooks.verify", () => {
  it("verifies signed raw body and rejects tampering, malformed headers, and stale timestamps", () => {
    const timestamp = 1_800_000_000;
    const body = Buffer.from('{"id":"evt_123","type":"credits.granted","workspace_id":"ws_shared","amount":100}');
    const secret = "test-signing-secret";
    const sig = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
    const header = `t=${timestamp},v1=${"0".repeat(64)},v1=${sig}`;

    const event = webhooks.verify(body, header, { secret, nowSeconds: timestamp + 1 });
    assert.equal(event.id, "evt_123");
    assert.equal(event.type, "credits.granted");
    assert.equal(event.workspaceId, "ws_shared");
    assert.equal(event.amount, 100);

    assert.throws(
      () => webhooks.verify(Buffer.concat([body, Buffer.from(" ")]), header, { secret, nowSeconds: timestamp + 1 }),
      WebhookSignatureError,
    );
    assert.throws(
      () => webhooks.verify(body, `t=${timestamp},${header}`, { secret, nowSeconds: timestamp + 1 }),
      WebhookSignatureError,
    );
    assert.throws(
      () => webhooks.verify(body, header, { secret, nowSeconds: timestamp + 301 }),
      WebhookSignatureError,
    );
  });
});
