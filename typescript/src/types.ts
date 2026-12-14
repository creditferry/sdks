export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export type TimestampInput = Date | string;

export interface CreditFerryOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

export interface AppleBinding {
  connectionId: string;
  appAccountToken: string;
}

export interface GooglePlayBinding {
  connectionId: string;
  obfuscatedAccountId: string;
}

export interface WalletCreation {
  walletId: string;
  externalRef: string | null;
  replayed: boolean;
  appleBinding: AppleBinding | null;
}

export interface BalanceAmounts {
  available: number;
  debt: number;
  netAvailable: number;
}

export interface WalletBalance extends BalanceAmounts {
  walletId: string;
  belowThreshold: boolean;
  asOf: string;
}

export interface LedgerEntry {
  entryId: number;
  eventId: string;
  entryType: string;
  bucketId: string | null;
  bucketExpiresAt: string | null;
  delta: number;
  effectiveAt: string;
  recordedAt: string;
  externalRef: string | null;
  reasonCode: string | null;
}

export interface LedgerPage {
  data: LedgerEntry[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface Grant extends BalanceAmounts {
  grantId: string;
  granted: number;
  debtRepaid: number;
  bucketId: string | null;
  replayed: boolean;
}

export interface Refund extends BalanceAmounts {
  refundId: string;
  originalChargeId: string;
  refunded: number;
  expired: number;
  debtRepaid: number;
  newBucketId: string | null;
  replayed: boolean;
}

export interface Revoke extends BalanceAmounts {
  revokeId: string;
  originalGrantId: string;
  revoked: number;
  expiredForgiven: number;
  debtAccrued: number;
  replayed: boolean;
}

export interface BucketDebit {
  bucketId: string;
  amount: number;
  expiresAt: string | null;
}

export interface Debit extends BalanceAmounts {
  bucketDebits: BucketDebit[];
  debtAccrued: number;
}

export interface Cap {
  capId: string;
  walletId: string;
  capLimit: number;
  spent: number;
  capRemaining: number;
  capReached: boolean;
}

export interface CapMutation extends Cap {
  replayed: boolean;
}

export interface Charge {
  chargeId: string;
  charged: number;
  debit: Debit;
  belowThreshold: boolean;
  replayed: boolean;
  cap: Cap | null;
}

export interface PurchaseFunding {
  amount: number;
}

export interface ApplePurchaseStatus {
  transactionId: string;
  status: "pending" | "failed" | "granted" | "refunded" | "expired";
  reason: string | null;
  grantId: string | null;
  amount: number | null;
}

export interface StripePurchaseStatus {
  paymentId: string;
  status: "pending" | "failed" | "granted" | "refunded" | "disputed" | "expired";
  reason: string | null;
  grantId: string | null;
  amount: number | null;
}

export interface GooglePlayPurchaseStatus {
  status: "pending" | "failed" | "granted" | "refunded";
  reason: string | null;
  orderId: string | null;
  grantId: string | null;
  amount: number | null;
  expiresAt: string | null;
}

export interface Notification {
  id: string;
  type: string;
  workspaceId: string;
  [key: string]: JsonValue;
}

export interface CreateWalletOptions {
  idempotencyKey: string;
  externalRef?: string | null;
  metadata?: JsonObject | null;
  appleConnectionId?: string;
}

export interface GetBalanceOptions {
  stopThreshold?: number;
}

export interface ListLedgerEntriesOptions {
  limit?: number;
  cursor?: string;
  entryType?: string | readonly string[];
  externalRef?: string;
  eventId?: string;
  effectiveFrom?: TimestampInput;
  effectiveTo?: TimestampInput;
}

export interface ChargeOptions {
  amount: number;
  idempotencyKey: string;
  allowOverdraft?: boolean;
  stopThreshold?: number;
  capId?: string | null;
  externalRef?: string | null;
  metadata?: JsonObject | null;
}

export interface GrantOptions {
  amount: number;
  idempotencyKey: string;
  expiresAt?: TimestampInput | null;
  externalRef?: string | null;
  rejectIfInDebt?: boolean;
}

export interface RefundChargeOptions {
  idempotencyKey: string;
  debtRefundTtl?: number | "permanent" | null;
  externalRef?: string | null;
}

export interface RevokeGrantOptions {
  idempotencyKey: string;
  externalRef?: string | null;
}

export interface CreateCapOptions {
  capLimit: number;
  idempotencyKey: string;
  externalRef?: string | null;
  metadata?: JsonObject | null;
}

export interface ExtendCapOptions {
  additionalLimit: number;
  idempotencyKey: string;
}

export interface BindWalletOptions {
  connectionId: string;
}

export interface SetPurchaseFundingOptions {
  connectionId: string;
  purchaseReference: string;
  amount: number;
}

export interface StripeCheckoutMetadataOptions {
  amount?: number | bigint;
  priceId?: string;
  workspaceId?: string;
  connectionId?: string;
  expiresAt?: TimestampInput;
}

export interface ApplePurchaseStatusOptions {
  connectionId: string;
  transactionId: string;
}

export interface StripePurchaseStatusOptions {
  connectionId: string;
  paymentId: string;
}

export type GooglePlayPurchaseStatusOptions =
  | { connectionId: string; purchaseToken: string; orderId?: string }
  | { connectionId: string; purchaseToken?: string; orderId: string };

export interface VerifyWebhookOptions {
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}
