import type { StripeCheckoutMetadataOptions, TimestampInput } from "./types.js";

const MAX_INT64 = (1n << 63n) - 1n;
const ISO_OFFSET_RE = /(?:Z|[+-]\d{2}:\d{2})$/;

function validateMetadataId(value: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 255 || value.includes("\0")) {
    throw new RangeError("Stripe funding identifiers must contain 1 to 255 characters.");
  }
  return value;
}

function formatPositiveInt64(amount: number | bigint): string {
  if (typeof amount === "bigint") {
    if (amount <= 0n || amount > MAX_INT64) {
      throw new RangeError("amount must be a positive signed 64-bit integer.");
    }
    return amount.toString();
  }
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError("amount must be a positive signed 64-bit integer.");
  }
  return String(amount);
}

function formatAwareTimestamp(value: TimestampInput): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new RangeError("expiresAt must be a valid Date.");
    }
    return value.toISOString();
  }
  if (typeof value !== "string" || !ISO_OFFSET_RE.test(value.trim())) {
    throw new RangeError("expiresAt must include a UTC offset.");
  }
  return value.trim();
}

/** Send a total amount or one mapped Price. Subscription invoices can supply their own Prices. */
export function checkoutMetadata(
  walletId: string,
  options: StripeCheckoutMetadataOptions = {},
): Record<string, string> {
  const metadata: Record<string, string> = {
    creditferry_wallet_id: validateMetadataId(walletId),
  };

  if (options.priceId !== undefined) {
    if (options.amount !== undefined) {
      throw new RangeError("Choose either amount or priceId.");
    }
    if (!/^price_[A-Za-z0-9]{1,249}$/.test(validateMetadataId(options.priceId))) {
      throw new RangeError("Expected a Stripe Price ID beginning with price_.");
    }
    metadata.creditferry_price_id = options.priceId;
  }
  if (options.amount !== undefined) {
    metadata.creditferry_amount = formatPositiveInt64(options.amount);
  }
  if (options.workspaceId !== undefined) {
    metadata.creditferry_workspace_id = validateMetadataId(options.workspaceId);
  }
  if (options.connectionId !== undefined) {
    metadata.creditferry_connection_id = validateMetadataId(options.connectionId);
  }
  if (options.expiresAt !== undefined) {
    if (options.amount === undefined && options.priceId === undefined) {
      throw new RangeError("Supply a credit amount or priceId when setting expiresAt.");
    }
    metadata.creditferry_expires_at = formatAwareTimestamp(options.expiresAt);
  }

  return metadata;
}
