export class CreditFerryError extends Error {
  readonly statusCode: number;
  readonly code: number | null;

  constructor(message: string, options: { statusCode: number; code?: number | null }) {
    super(message);
    this.name = "CreditFerryError";
    this.statusCode = options.statusCode;
    this.code = options.code ?? null;
  }
}

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookSignatureError";
  }
}
