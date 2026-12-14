import { createHmac, timingSafeEqual } from "node:crypto";

import { WebhookSignatureError } from "./errors.js";
import type { JsonValue, Notification, VerifyWebhookOptions } from "./types.js";

const HEX_64_RE = /^[0-9a-f]{64}$/;
const DIGITS_RE = /^[0-9]{1,20}$/;

/** Verify the CreditFerry-Signature header against the exact request bytes, then parse the event. */
export function verify(
  body: Uint8Array | string,
  signature: string | null | undefined,
  options: VerifyWebhookOptions,
): Notification {
  const { secret, toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000) } = options;

  if (!secret) {
    throw new RangeError("A CreditFerry webhook signing secret is required.");
  }
  if (!Number.isInteger(toleranceSeconds) || toleranceSeconds < 0) {
    throw new RangeError("toleranceSeconds must be a nonnegative integer.");
  }
  if (!signature) {
    throw new WebhookSignatureError("Missing CreditFerry-Signature header.");
  }

  const timestamps: string[] = [];
  const signatures: string[] = [];
  for (const rawPart of signature.split(",")) {
    const part = rawPart.trim();
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (name === "t") timestamps.push(value);
    else if (name === "v1") signatures.push(value);
  }

  if (timestamps.length !== 1 || signatures.length === 0) {
    throw new WebhookSignatureError("Malformed CreditFerry-Signature header.");
  }

  const timestamp = timestamps[0]!;
  if (!DIGITS_RE.test(timestamp)) {
    throw new WebhookSignatureError("Invalid CreditFerry webhook timestamp.");
  }
  if (Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    throw new WebhookSignatureError("CreditFerry webhook timestamp is outside the tolerance.");
  }

  const bodyBytes = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  const expectedHex = createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(Buffer.from(`${timestamp}.`, "ascii"))
    .update(bodyBytes)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "ascii");

  const valid = signatures.some((candidate) => {
    if (!HEX_64_RE.test(candidate)) return false;
    return timingSafeEqual(expectedBuf, Buffer.from(candidate, "ascii"));
  });
  if (!valid) {
    throw new WebhookSignatureError("Invalid CreditFerry webhook signature.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyBytes.toString("utf8"));
  } catch {
    throw new RangeError("Invalid CreditFerry notification payload.");
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    typeof (parsed as Record<string, unknown>).id !== "string" ||
    !(parsed as Record<string, string>).id ||
    typeof (parsed as Record<string, unknown>).type !== "string" ||
    !(parsed as Record<string, string>).type ||
    typeof (parsed as Record<string, unknown>).workspace_id !== "string" ||
    !(parsed as Record<string, string>).workspace_id
  ) {
    throw new RangeError("Invalid CreditFerry notification payload.");
  }

  const record = parsed as Record<string, JsonValue>;
  const { workspace_id, ...rest } = record;
  return {
    ...rest,
    id: record.id as string,
    type: record.type as string,
    workspaceId: workspace_id as string,
  };
}
