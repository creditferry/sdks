import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CreditFerry, CreditFerryError } from "../dist/index.js";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("CreditFerry TypeScript SDK", () => {
  it("creates a wallet with Apple binding and checks Apple purchase status", async () => {
    const token = "c1493743-1c7b-4de3-ad3e-22bb8bd4b7b9";
    const calls: Array<[string, string]> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(input.toString());
      const method = init?.method ?? "GET";
      calls.push([method, url.pathname]);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Authorization"), "Bearer test-key");

      if (method === "POST") {
        assert.equal(headers.get("Idempotency-Key"), "wallet:maya");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.apple_connection_id, "conn_example");
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            wallet_id: "wal_maya",
            external_ref: "maya",
            replayed: false,
            apple_binding: { connection_id: "conn_example", app_account_token: token },
          },
        });
      }

      assert.equal(headers.get("Idempotency-Key"), null);
      return jsonResponse({
        code: 0,
        message: "ok",
        data: { transaction_id: "123", status: "granted", grant_id: "grant_123", amount: 800 },
      });
    };

    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });
    const wallet = await sdk.wallets.create({
      idempotencyKey: "wallet:maya",
      externalRef: "maya",
      appleConnectionId: "conn_example",
    });
    assert.equal(wallet.walletId, "wal_maya");
    assert.equal(wallet.appleBinding?.appAccountToken, token);

    const status = await sdk.purchases.getStatus(wallet.walletId, {
      connectionId: "conn_example",
      transactionId: "123",
    });
    assert.deepEqual(status, { transactionId: "123", status: "granted", reason: null, grantId: "grant_123", amount: 800 });
    assert.deepEqual(calls, [
      ["POST", "/v1/wallets"],
      ["GET", "/v1/wallets/wal_maya/purchases/apple/conn_example/123"],
    ]);
  });

  it("handles grants, charges, caps, refunds, revocations, and balance reads", async () => {
    const calls: Array<{ method: string; path: string; search: string; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(input.toString());
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: url.pathname, search: url.search, body });

      if (url.pathname.endsWith("/grants")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            grant_id: "gnt_1",
            granted: 100,
            debt_repaid: 0,
            bucket_id: "bkt_1",
            available: 100,
            debt: 0,
            net_available: 100,
            replayed: false,
          },
        });
      }
      if (url.pathname.endsWith("/caps")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            cap_id: "cap_1",
            wallet_id: "wal_1",
            cap_limit: 50,
            spent: 0,
            cap_remaining: 50,
            cap_reached: false,
            replayed: false,
          },
        });
      }
      if (url.pathname.endsWith("/caps/cap_1")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            cap_id: "cap_1",
            wallet_id: "wal_1",
            cap_limit: 50,
            spent: 20,
            cap_remaining: 30,
            cap_reached: false,
          },
        });
      }
      if (url.pathname.endsWith("/caps/cap_1/extend")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            cap_id: "cap_1",
            wallet_id: "wal_1",
            cap_limit: 80,
            spent: 20,
            cap_remaining: 60,
            cap_reached: false,
            replayed: false,
          },
        });
      }
      if (url.pathname.endsWith("/charges")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            charge_id: "chg_1",
            charged: 20,
            debit: {
              available: 80,
              debt: 0,
              net_available: 80,
              bucket_debits: [{ bucket_id: "bkt_1", amount: 20, expires_at: null }],
              debt_accrued: 0,
            },
            below_threshold: false,
            replayed: false,
            cap: {
              cap_id: "cap_1",
              wallet_id: "wal_1",
              cap_limit: 50,
              spent: 20,
              cap_remaining: 30,
              cap_reached: false,
            },
          },
        });
      }
      if (url.pathname.endsWith("/refund")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            refund_id: "rfd_1",
            original_charge_id: "chg_1",
            refunded: 20,
            expired: 0,
            debt_repaid: 0,
            new_bucket_id: null,
            available: 100,
            debt: 0,
            net_available: 100,
            replayed: false,
          },
        });
      }
      if (url.pathname.endsWith("/revoke")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: {
            revoke_id: "rvk_1",
            original_grant_id: "gnt_1",
            revoked: 100,
            expired_forgiven: 0,
            debt_accrued: 0,
            available: 0,
            debt: 0,
            net_available: 0,
            replayed: false,
          },
        });
      }
      return jsonResponse({
        code: 0,
        message: "ok",
        data: {
          wallet_id: "wal_1",
          available: 80,
          debt: 0,
          net_available: 80,
          below_threshold: false,
          as_of: "2026-12-13T00:00:00Z",
        },
      });
    };

    const sdk = new CreditFerry({ apiKey: "cf_test", baseUrl: "https://api.creditferry.dev/", fetch: mockFetch });

    const grant = await sdk.wallets.grant("wal_1", { amount: 100, idempotencyKey: "grant:1" });
    assert.equal(grant.grantId, "gnt_1");
    assert.equal(grant.available, 100);

    const cap = await sdk.caps.create("wal_1", { capLimit: 50, idempotencyKey: "cap:1" });
    assert.equal(cap.capId, "cap_1");

    const charge = await sdk.wallets.charge("wal_1", {
      amount: 20,
      capId: cap.capId,
      idempotencyKey: "charge:1",
      allowOverdraft: false,
    });
    assert.equal(charge.chargeId, "chg_1");
    assert.equal(charge.debit.bucketDebits[0]?.bucketId, "bkt_1");
    assert.equal(charge.cap?.spent, 20);

    const capRead = await sdk.caps.get("wal_1", "cap_1");
    assert.equal(capRead.capRemaining, 30);

    const extended = await sdk.caps.extend("wal_1", "cap_1", { additionalLimit: 30, idempotencyKey: "cap:ext:1" });
    assert.equal(extended.capLimit, 80);

    const balance = await sdk.wallets.getBalance("wal_1", { stopThreshold: 10 });
    assert.equal(balance.netAvailable, 80);

    const refund = await sdk.wallets.refundCharge("wal_1", "chg_1", { idempotencyKey: "refund:1" });
    assert.equal(refund.refundId, "rfd_1");

    const revoke = await sdk.wallets.revokeGrant("wal_1", "gnt_1", { idempotencyKey: "revoke:1" });
    assert.equal(revoke.revokeId, "rvk_1");

    assert.equal(calls.find((c) => c.path.endsWith("/balance"))?.search, "?stop_threshold=10");
  });

  it("paginates ledger entries with filters", async () => {
    const effectiveFrom = new Date("2030-01-10T00:00:00.000Z");
    const effectiveTo = new Date("2030-01-11T00:00:00.000Z");
    const seenCursors: Array<string | null> = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(input.toString());
      assert.equal(url.pathname, "/v1/wallets/wal_maya/ledger");
      assert.deepEqual(url.searchParams.getAll("entry_type"), ["CHARGE", "CHARGE_DEBT"]);
      assert.equal(url.searchParams.get("external_ref"), "session_456");
      assert.equal(url.searchParams.get("event_id"), "ch_123");
      assert.equal(url.searchParams.get("effective_from"), effectiveFrom.toISOString());
      assert.equal(url.searchParams.get("effective_to"), effectiveTo.toISOString());
      const cursor = url.searchParams.get("cursor");
      seenCursors.push(cursor);
      return jsonResponse({
        code: 0,
        message: "ok",
        data: {
          data: [
            {
              entry_id: cursor === null ? 42 : 41,
              event_id: "ch_123",
              entry_type: cursor === null ? "CHARGE_DEBT" : "CHARGE",
              delta: cursor === null ? -5 : -20,
              bucket_id: cursor === null ? null : "bkt_123",
              bucket_expires_at: null,
              effective_at: effectiveFrom.toISOString(),
              recorded_at: effectiveFrom.toISOString(),
              external_ref: "session_456",
              reason_code: null,
            },
          ],
          has_more: cursor === null,
          next_cursor: cursor === null ? "42" : null,
        },
      });
    };

    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });
    const filters = {
      entryType: ["CHARGE", "CHARGE_DEBT"],
      externalRef: "session_456",
      eventId: "ch_123",
      effectiveFrom,
      effectiveTo,
      limit: 1,
    };

    const page1 = await sdk.wallets.listLedgerEntries("wal_maya", filters);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.nextCursor, "42");
    assert.equal(page1.data[0]?.entryId, 42);
    assert.equal(page1.data[0]?.delta, -5);

    const page2 = await sdk.wallets.listLedgerEntries("wal_maya", { ...filters, cursor: page1.nextCursor! });
    assert.equal(page2.hasMore, false);
    assert.equal(page2.nextCursor, null);
    assert.equal(page2.data[0]?.entryId, 41);
    assert.deepEqual(seenCursors, [null, "42"]);
  });

  it("supports Stripe, Google Play bindings, purchase funding, and purchase status", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(input.toString());
      const method = init?.method ?? "GET";
      if (method === "PUT" && url.pathname.includes("/google-play-bindings/")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: { connection_id: "conn_gp", obfuscated_account_id: "11111111-1111-1111-1111-111111111111" },
        });
      }
      if (method === "PUT" && url.pathname.includes("/purchase-funding/")) {
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body, { purchase_reference: "play-token", amount: 500 });
        return jsonResponse({ code: 0, message: "ok", data: { amount: 500 } });
      }
      if (method === "GET" && url.pathname.includes("/purchases/stripe/")) {
        return jsonResponse({
          code: 0,
          message: "ok",
          data: { payment_id: "pi_123", status: "granted", grant_id: "gnt_stripe", amount: 100 },
        });
      }
      if (method === "POST" && url.pathname.includes("/purchases/google-play/")) {
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body, { purchase_token: "tok_abc", order_id: null });
        return jsonResponse({
          code: 0,
          message: "ok",
          data: { status: "granted", order_id: "GPA.1", grant_id: "gnt_gp", amount: 500, expires_at: null },
        });
      }
      return jsonResponse({ code: 1, message: "unexpected" }, 404);
    };

    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });
    const gpBind = await sdk.googlePlay.bindWallet("wal_1", { connectionId: "conn_gp" });
    assert.equal(gpBind.obfuscatedAccountId, "11111111-1111-1111-1111-111111111111");

    const funding = await sdk.purchases.setFunding("wal_1", {
      connectionId: "conn_gp",
      purchaseReference: "play-token",
      amount: 500,
    });
    assert.equal(funding.amount, 500);

    const stripeStatus = await sdk.purchases.getStatus("wal_1", { connectionId: "conn_stripe", paymentId: "pi_123" });
    assert.equal(stripeStatus.grantId, "gnt_stripe");
    assert.equal(stripeStatus.reason, null);

    const gpStatus = await sdk.purchases.getStatus("wal_1", { connectionId: "conn_gp", purchaseToken: "tok_abc" });
    assert.equal(gpStatus.orderId, "GPA.1");
  });

  it("returns mobile grant failure reasons without a grant", async () => {
    const mockFetch: typeof fetch = async () => jsonResponse({
      code: 0, message: "ok",
      data: { transaction_id: "123", order_id: "GPA.1", status: "failed", reason: "unmapped_product" },
    });
    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });
    const apple = await sdk.purchases.getStatus("wal_1", { connectionId: "conn_ios", transactionId: "123" });
    const play = await sdk.purchases.getStatus("wal_1", { connectionId: "conn_gp", orderId: "GPA.1" });
    for (const result of [apple, play]) {
      assert.equal(result.status, "failed");
      assert.equal(result.reason, "unmapped_product");
      assert.equal(result.grantId, null);
      assert.equal(result.amount, null);
    }
  });

  it("reports the Stripe grant failure reason for a paid Checkout", async () => {
    const mockFetch: typeof fetch = async () => jsonResponse({
      code: 0,
      message: "ok",
      data: { payment_id: "pi_paid", status: "failed", reason: "missing_credit_metadata", grant_id: null, amount: null },
    });
    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });
    const purchase = await sdk.purchases.getStatus("wal_1", { connectionId: "conn_stripe", paymentId: "pi_paid" });
    assert.deepEqual(purchase, {
      paymentId: "pi_paid", status: "failed", reason: "missing_credit_metadata", grantId: null, amount: null,
    });
  });

  it("throws CreditFerryError on nonzero API code and rejects invalid path segments", async () => {
    const mockFetch: typeof fetch = async () =>
      jsonResponse({ code: 1103, message: "Key reused", data: null }, 409);

    const sdk = new CreditFerry({ apiKey: "test-key", baseUrl: "https://test.example", fetch: mockFetch });

    await assert.rejects(
      () => sdk.wallets.create({ idempotencyKey: "wallet:dup" }),
      (error: unknown) => {
        assert.ok(error instanceof CreditFerryError);
        assert.equal(error.statusCode, 409);
        assert.equal(error.code, 1103);
        assert.equal(error.message, "Key reused");
        return true;
      },
    );

    await assert.rejects(() => sdk.wallets.getBalance("../escape"), RangeError);
  });
});
