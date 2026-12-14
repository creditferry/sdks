import { CreditFerryError } from "./errors.js";
import * as stripeHelpers from "./stripe.js";
import type {
  AppleBinding,
  ApplePurchaseStatus,
  ApplePurchaseStatusOptions,
  BindWalletOptions,
  BucketDebit,
  Cap,
  CapMutation,
  Charge,
  ChargeOptions,
  CreateCapOptions,
  CreateWalletOptions,
  CreditFerryOptions,
  Debit,
  ExtendCapOptions,
  GetBalanceOptions,
  GooglePlayBinding,
  GooglePlayPurchaseStatus,
  GooglePlayPurchaseStatusOptions,
  Grant,
  GrantOptions,
  JsonObject,
  JsonValue,
  LedgerEntry,
  LedgerPage,
  ListLedgerEntriesOptions,
  PurchaseFunding,
  Refund,
  RefundChargeOptions,
  Revoke,
  RevokeGrantOptions,
  SetPurchaseFundingOptions,
  StripePurchaseStatus,
  StripePurchaseStatusOptions,
  TimestampInput,
  WalletBalance,
  WalletCreation,
} from "./types.js";
import * as webhookHelpers from "./webhooks.js";

type WireRecord = Record<string, unknown>;

function encodeSegment(value: string): string {
  if (!value || value === "." || value === ".." || value.includes("/")) {
    throw new RangeError("An identifier must be a nonempty URL path segment.");
  }
  return encodeURIComponent(value);
}

function formatTimestamp(value: TimestampInput): string {
  return value instanceof Date ? value.toISOString() : value;
}

function asRecord(value: unknown, statusCode: number): WireRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CreditFerryError("CreditFerry returned invalid response data.", { statusCode });
  }
  return value as WireRecord;
}

function mapAppleBinding(raw: WireRecord): AppleBinding {
  return {
    connectionId: String(raw.connection_id),
    appAccountToken: String(raw.app_account_token),
  };
}

function mapGooglePlayBinding(raw: WireRecord): GooglePlayBinding {
  return {
    connectionId: String(raw.connection_id),
    obfuscatedAccountId: String(raw.obfuscated_account_id),
  };
}

function mapCap(raw: WireRecord): Cap {
  return {
    capId: String(raw.cap_id),
    walletId: String(raw.wallet_id),
    capLimit: Number(raw.cap_limit),
    spent: Number(raw.spent),
    capRemaining: Number(raw.cap_remaining),
    capReached: Boolean(raw.cap_reached),
  };
}

function mapCapMutation(raw: WireRecord): CapMutation {
  return {
    ...mapCap(raw),
    replayed: Boolean(raw.replayed),
  };
}

function mapBucketDebit(raw: WireRecord): BucketDebit {
  return {
    bucketId: String(raw.bucket_id),
    amount: Number(raw.amount),
    expiresAt: raw.expires_at === null || raw.expires_at === undefined ? null : String(raw.expires_at),
  };
}

function mapDebit(raw: WireRecord): Debit {
  const debits = Array.isArray(raw.bucket_debits) ? raw.bucket_debits : [];
  return {
    available: Number(raw.available),
    debt: Number(raw.debt),
    netAvailable: Number(raw.net_available),
    bucketDebits: debits.map((item) => mapBucketDebit(item as WireRecord)),
    debtAccrued: Number(raw.debt_accrued),
  };
}

function mapLedgerEntry(raw: WireRecord): LedgerEntry {
  return {
    entryId: Number(raw.entry_id),
    eventId: String(raw.event_id),
    entryType: String(raw.entry_type),
    bucketId: raw.bucket_id === null || raw.bucket_id === undefined ? null : String(raw.bucket_id),
    bucketExpiresAt:
      raw.bucket_expires_at === null || raw.bucket_expires_at === undefined ? null : String(raw.bucket_expires_at),
    delta: Number(raw.delta),
    effectiveAt: String(raw.effective_at),
    recordedAt: String(raw.recorded_at),
    externalRef: raw.external_ref === null || raw.external_ref === undefined ? null : String(raw.external_ref),
    reasonCode: raw.reason_code === null || raw.reason_code === undefined ? null : String(raw.reason_code),
  };
}

export class CreditFerry {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  readonly wallets: Wallets;
  readonly caps: Caps;
  readonly apple: Apple;
  readonly googlePlay: GooglePlay;
  readonly stripe = stripeHelpers;
  readonly purchases: Purchases;
  readonly webhooks = webhookHelpers;

  constructor(options: CreditFerryOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = `${options.baseUrl.replace(/\/+$/, "")}/`;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;

    this.wallets = new Wallets(this);
    this.caps = new Caps(this);
    this.apple = new Apple(this);
    this.googlePlay = new GooglePlay(this);
    this.purchases = new Purchases(this);
  }

  /** @internal */
  async _request<T>(
    method: string,
    path: string,
    mapper: (raw: WireRecord) => T,
    options: {
      body?: JsonObject;
      query?: URLSearchParams;
      idempotencyKey?: string;
    } = {},
  ): Promise<T> {
    const url = new URL(path, this.baseUrl);
    if (options.query) {
      url.search = options.query.toString();
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
    };
    if (options.idempotencyKey !== undefined) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const response = await this.fetchImpl(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    let envelope: unknown;
    try {
      envelope = await response.json();
    } catch {
      throw new CreditFerryError("CreditFerry returned an invalid response.", { statusCode: response.status });
    }

    if (
      typeof envelope !== "object" ||
      envelope === null ||
      Array.isArray(envelope) ||
      typeof (envelope as WireRecord).code !== "number" ||
      !Number.isInteger((envelope as WireRecord).code) ||
      typeof (envelope as WireRecord).message !== "string"
    ) {
      throw new CreditFerryError("CreditFerry returned an invalid response.", { statusCode: response.status });
    }

    const { code, message, data } = envelope as { code: number; message: string; data?: JsonValue };
    if (!response.ok || code !== 0) {
      throw new CreditFerryError(message, { statusCode: response.status, code });
    }

    return mapper(asRecord(data, response.status));
  }
}

export class Wallets {
  constructor(private readonly client: CreditFerry) {}

  async create(options: CreateWalletOptions): Promise<WalletCreation> {
    const body: JsonObject = {
      external_ref: options.externalRef ?? null,
      metadata: options.metadata ?? null,
    };
    if (options.appleConnectionId !== undefined) {
      body.apple_connection_id = options.appleConnectionId;
    }
    return this.client._request(
      "POST",
      "v1/wallets",
      (raw) => ({
        walletId: String(raw.wallet_id),
        externalRef: raw.external_ref === null || raw.external_ref === undefined ? null : String(raw.external_ref),
        replayed: Boolean(raw.replayed),
        appleBinding:
          raw.apple_binding !== null && raw.apple_binding !== undefined
            ? mapAppleBinding(raw.apple_binding as WireRecord)
            : null,
      }),
      { body, idempotencyKey: options.idempotencyKey },
    );
  }

  async getBalance(walletId: string, options: GetBalanceOptions = {}): Promise<WalletBalance> {
    const query = new URLSearchParams({ stop_threshold: String(options.stopThreshold ?? 0) });
    return this.client._request(
      "GET",
      `v1/wallets/${encodeSegment(walletId)}/balance`,
      (raw) => ({
        walletId: String(raw.wallet_id),
        available: Number(raw.available),
        debt: Number(raw.debt),
        netAvailable: Number(raw.net_available),
        belowThreshold: Boolean(raw.below_threshold),
        asOf: String(raw.as_of),
      }),
      { query },
    );
  }

  async listLedgerEntries(walletId: string, options: ListLedgerEntriesOptions = {}): Promise<LedgerPage> {
    const query = new URLSearchParams();
    query.set("limit", String(options.limit ?? 50));
    if (options.cursor !== undefined) query.set("cursor", options.cursor);
    if (options.entryType !== undefined) {
      const types = typeof options.entryType === "string" ? [options.entryType] : options.entryType;
      for (const entryType of types) {
        query.append("entry_type", entryType);
      }
    }
    if (options.externalRef !== undefined) query.set("external_ref", options.externalRef);
    if (options.eventId !== undefined) query.set("event_id", options.eventId);
    if (options.effectiveFrom !== undefined) query.set("effective_from", formatTimestamp(options.effectiveFrom));
    if (options.effectiveTo !== undefined) query.set("effective_to", formatTimestamp(options.effectiveTo));

    return this.client._request(
      "GET",
      `v1/wallets/${encodeSegment(walletId)}/ledger`,
      (raw) => ({
        data: (Array.isArray(raw.data) ? raw.data : []).map((row) => mapLedgerEntry(row as WireRecord)),
        hasMore: Boolean(raw.has_more),
        nextCursor: raw.next_cursor === null || raw.next_cursor === undefined ? null : String(raw.next_cursor),
      }),
      { query },
    );
  }

  async grant(walletId: string, options: GrantOptions): Promise<Grant> {
    return this.client._request(
      "POST",
      `v1/wallets/${encodeSegment(walletId)}/grants`,
      (raw) => ({
        grantId: String(raw.grant_id),
        granted: Number(raw.granted),
        debtRepaid: Number(raw.debt_repaid),
        bucketId: raw.bucket_id === null || raw.bucket_id === undefined ? null : String(raw.bucket_id),
        available: Number(raw.available),
        debt: Number(raw.debt),
        netAvailable: Number(raw.net_available),
        replayed: Boolean(raw.replayed),
      }),
      {
        idempotencyKey: options.idempotencyKey,
        body: {
          amount: options.amount,
          expires_at:
            options.expiresAt !== undefined && options.expiresAt !== null ? formatTimestamp(options.expiresAt) : null,
          external_ref: options.externalRef ?? null,
          reject_if_in_debt: options.rejectIfInDebt ?? false,
        },
      },
    );
  }

  async charge(walletId: string, options: ChargeOptions): Promise<Charge> {
    return this.client._request(
      "POST",
      `v1/wallets/${encodeSegment(walletId)}/charges`,
      (raw) => ({
        chargeId: String(raw.charge_id),
        charged: Number(raw.charged),
        debit: mapDebit(raw.debit as WireRecord),
        belowThreshold: Boolean(raw.below_threshold),
        replayed: Boolean(raw.replayed),
        cap: raw.cap !== null && raw.cap !== undefined ? mapCap(raw.cap as WireRecord) : null,
      }),
      {
        idempotencyKey: options.idempotencyKey,
        body: {
          amount: options.amount,
          allow_overdraft: options.allowOverdraft ?? true,
          stop_threshold: options.stopThreshold ?? 0,
          cap_id: options.capId ?? null,
          external_ref: options.externalRef ?? null,
          metadata: options.metadata ?? null,
        },
      },
    );
  }

  async refundCharge(walletId: string, chargeId: string, options: RefundChargeOptions): Promise<Refund> {
    return this.client._request(
      "POST",
      `v1/wallets/${encodeSegment(walletId)}/charges/${encodeSegment(chargeId)}/refund`,
      (raw) => ({
        refundId: String(raw.refund_id),
        originalChargeId: String(raw.original_charge_id),
        refunded: Number(raw.refunded),
        expired: Number(raw.expired),
        debtRepaid: Number(raw.debt_repaid),
        newBucketId: raw.new_bucket_id === null || raw.new_bucket_id === undefined ? null : String(raw.new_bucket_id),
        available: Number(raw.available),
        debt: Number(raw.debt),
        netAvailable: Number(raw.net_available),
        replayed: Boolean(raw.replayed),
      }),
      {
        idempotencyKey: options.idempotencyKey,
        body: {
          debt_refund_ttl: options.debtRefundTtl ?? null,
          external_ref: options.externalRef ?? null,
        },
      },
    );
  }

  async revokeGrant(walletId: string, grantId: string, options: RevokeGrantOptions): Promise<Revoke> {
    return this.client._request(
      "POST",
      `v1/wallets/${encodeSegment(walletId)}/grants/${encodeSegment(grantId)}/revoke`,
      (raw) => ({
        revokeId: String(raw.revoke_id),
        originalGrantId: String(raw.original_grant_id),
        revoked: Number(raw.revoked),
        expiredForgiven: Number(raw.expired_forgiven),
        debtAccrued: Number(raw.debt_accrued),
        available: Number(raw.available),
        debt: Number(raw.debt),
        netAvailable: Number(raw.net_available),
        replayed: Boolean(raw.replayed),
      }),
      {
        idempotencyKey: options.idempotencyKey,
        body: {
          external_ref: options.externalRef ?? null,
        },
      },
    );
  }
}

export class Caps {
  constructor(private readonly client: CreditFerry) {}

  async create(walletId: string, options: CreateCapOptions): Promise<CapMutation> {
    return this.client._request("POST", `v1/wallets/${encodeSegment(walletId)}/caps`, mapCapMutation, {
      idempotencyKey: options.idempotencyKey,
      body: {
        cap_limit: options.capLimit,
        external_ref: options.externalRef ?? null,
        metadata: options.metadata ?? null,
      },
    });
  }

  async get(walletId: string, capId: string): Promise<Cap> {
    return this.client._request(
      "GET",
      `v1/wallets/${encodeSegment(walletId)}/caps/${encodeSegment(capId)}`,
      mapCap,
    );
  }

  async extend(walletId: string, capId: string, options: ExtendCapOptions): Promise<CapMutation> {
    return this.client._request(
      "POST",
      `v1/wallets/${encodeSegment(walletId)}/caps/${encodeSegment(capId)}/extend`,
      mapCapMutation,
      {
        idempotencyKey: options.idempotencyKey,
        body: { additional_limit: options.additionalLimit },
      },
    );
  }
}

export class Apple {
  constructor(private readonly client: CreditFerry) {}

  async bindWallet(walletId: string, options: BindWalletOptions): Promise<AppleBinding> {
    return this.client._request(
      "PUT",
      `v1/wallets/${encodeSegment(walletId)}/apple-bindings/${encodeSegment(options.connectionId)}`,
      mapAppleBinding,
    );
  }
}

export class GooglePlay {
  constructor(private readonly client: CreditFerry) {}

  async bindWallet(walletId: string, options: BindWalletOptions): Promise<GooglePlayBinding> {
    return this.client._request(
      "PUT",
      `v1/wallets/${encodeSegment(walletId)}/google-play-bindings/${encodeSegment(options.connectionId)}`,
      mapGooglePlayBinding,
    );
  }
}

export class Purchases {
  constructor(private readonly client: CreditFerry) {}

  async setFunding(walletId: string, options: SetPurchaseFundingOptions): Promise<PurchaseFunding> {
    return this.client._request(
      "PUT",
      `v1/wallets/${encodeSegment(walletId)}/purchase-funding/${encodeSegment(options.connectionId)}`,
      (raw) => ({ amount: Number(raw.amount) }),
      {
        body: {
          purchase_reference: options.purchaseReference,
          amount: options.amount,
        },
      },
    );
  }

  async getStatus(walletId: string, options: ApplePurchaseStatusOptions): Promise<ApplePurchaseStatus>;
  async getStatus(walletId: string, options: StripePurchaseStatusOptions): Promise<StripePurchaseStatus>;
  async getStatus(walletId: string, options: GooglePlayPurchaseStatusOptions): Promise<GooglePlayPurchaseStatus>;
  async getStatus(
    walletId: string,
    options: ApplePurchaseStatusOptions | StripePurchaseStatusOptions | GooglePlayPurchaseStatusOptions,
  ): Promise<ApplePurchaseStatus | StripePurchaseStatus | GooglePlayPurchaseStatus> {
    const hasTransactionId = "transactionId" in options && options.transactionId !== undefined;
    const hasPaymentId = "paymentId" in options && options.paymentId !== undefined;
    const hasGooglePlay =
      ("purchaseToken" in options && options.purchaseToken !== undefined) ||
      ("orderId" in options && options.orderId !== undefined);

    if (Number(hasTransactionId) + Number(hasPaymentId) + Number(hasGooglePlay) !== 1) {
      throw new RangeError(
        "Supply one provider's reference. Use transactionId for Apple, paymentId for Stripe, or purchaseToken or orderId for Google Play.",
      );
    }

    const base = `v1/wallets/${encodeSegment(walletId)}/purchases`;
    const connection = encodeSegment(options.connectionId);

    if (hasTransactionId) {
      const { transactionId } = options as ApplePurchaseStatusOptions;
      return this.client._request("GET", `${base}/apple/${connection}/${encodeSegment(transactionId)}`, (raw) => ({
        transactionId: String(raw.transaction_id),
        status: raw.status as ApplePurchaseStatus["status"],
        reason: raw.reason == null ? null : String(raw.reason),
        grantId: raw.grant_id === null || raw.grant_id === undefined ? null : String(raw.grant_id),
        amount: raw.amount === null || raw.amount === undefined ? null : Number(raw.amount),
      }));
    }

    if (hasPaymentId) {
      const { paymentId } = options as StripePurchaseStatusOptions;
      return this.client._request("GET", `${base}/stripe/${connection}/${encodeSegment(paymentId)}`, (raw) => ({
        paymentId: String(raw.payment_id),
        status: raw.status as StripePurchaseStatus["status"],
        reason: raw.reason == null ? null : String(raw.reason),
        grantId: raw.grant_id === null || raw.grant_id === undefined ? null : String(raw.grant_id),
        amount: raw.amount === null || raw.amount === undefined ? null : Number(raw.amount),
      }));
    }

    const gp = options as GooglePlayPurchaseStatusOptions;
    return this.client._request(
      "POST",
      `${base}/google-play/${connection}`,
      (raw) => ({
        status: raw.status as GooglePlayPurchaseStatus["status"],
        reason: raw.reason == null ? null : String(raw.reason),
        orderId: raw.order_id === null || raw.order_id === undefined ? null : String(raw.order_id),
        grantId: raw.grant_id === null || raw.grant_id === undefined ? null : String(raw.grant_id),
        amount: raw.amount === null || raw.amount === undefined ? null : Number(raw.amount),
        expiresAt: raw.expires_at === null || raw.expires_at === undefined ? null : String(raw.expires_at),
      }),
      {
        body: {
          purchase_token: gp.purchaseToken ?? null,
          order_id: gp.orderId ?? null,
        },
      },
    );
  }
}
