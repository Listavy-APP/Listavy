// Stripe PayoutIntent calls for Global Payouts sending. Same v2 conventions as recipient.ts.
// Field names in responses are read defensively. The raw object is always stored, so the sandbox probe can
// confirm the real shape. Endpoint paths: POST payout_intents, POST payout_intents/{id}/confirm, GET retrieve
// (confirmed by Sam's sandbox probe). GET outbound_payments/{id} and GET financial_accounts/{id} are from the docs.
import { STRIPE_V2_VERSION, StripeV2Error, type StripeRecipientConfig } from "./recipient.ts";

const API = "https://api.stripe.com";

async function v2(cfg: StripeRecipientConfig, method: "GET" | "POST", path: string, opts: {
  body?: unknown;
  stripeAccount?: string;
  idempotencyKey?: string;
} = {}): Promise<Record<string, unknown>> {
  const doFetch = cfg.fetch ?? fetch;
  const headers: Record<string, string> = {
    Authorization: "Bearer " + cfg.secretKey,
    "Stripe-Version": STRIPE_V2_VERSION,
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.stripeAccount) headers["Stripe-Context"] = opts.stripeAccount;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const res = await doFetch(API + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new StripeV2Error(data?.error?.message ?? "Error de Stripe.", res.status, data?.error?.code ?? null);
  }
  return data;
}

export function createPayoutIntent(cfg: StripeRecipientConfig, body: unknown, idempotencyKey: string) {
  return v2(cfg, "POST", "/v2/money_management/payout_intents", { body, idempotencyKey });
}

export function confirmPayoutIntent(cfg: StripeRecipientConfig, id: string, idempotencyKey: string) {
  return v2(cfg, "POST", `/v2/money_management/payout_intents/${encodeURIComponent(id)}/confirm`, { body: {}, idempotencyKey });
}

/** Cancels an unconfirmed PayoutIntent so it can never be confirmed afterward. Sandbox probe: endpoint exists. */
export function cancelPayoutIntent(cfg: StripeRecipientConfig, id: string, idempotencyKey: string) {
  return v2(cfg, "POST", `/v2/money_management/payout_intents/${encodeURIComponent(id)}/cancel`, { body: {}, idempotencyKey });
}

export function retrievePayoutIntent(cfg: StripeRecipientConfig, id: string) {
  return v2(cfg, "GET", `/v2/money_management/payout_intents/${encodeURIComponent(id)}`);
}

export function retrieveOutboundPayment(cfg: StripeRecipientConfig, id: string) {
  return v2(cfg, "GET", `/v2/money_management/outbound_payments/${encodeURIComponent(id)}`);
}

export function retrieveFinancialAccount(cfg: StripeRecipientConfig, id: string) {
  return v2(cfg, "GET", `/v2/money_management/financial_accounts/${encodeURIComponent(id)}`);
}

/** Reads a nested field by dot path. Returns undefined when any step is missing. */
export function pick(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}
