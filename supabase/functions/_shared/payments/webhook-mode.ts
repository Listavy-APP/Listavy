// Stripe webhook secret by event mode. Pure: no Deno or npm imports, so the domain tests can run under Node.
// Each Stripe endpoint signs its events with its own secret. Live events need the live endpoint's secret
// (STRIPE_WEBHOOK_SECRET). Test events need the test endpoint's secret (STRIPE_WEBHOOK_SECRET_TEST).
//
// The event's livemode is read from the raw body BEFORE verification, and only chooses which secret to verify with.
// The signature check still decides: a forged livemode fails the check with the other secret.
//
//   livemode true  → live secret. Unset → 503 "webhook not configured" (unchanged).
//   livemode false → test secret. Unset → 400 "invalid signature" (fail closed).
//   livemode missing or body not JSON → 400 "invalid signature".

export type WebhookEventMode = "live" | "test";

export type WebhookSecrets = { live: string; test: string };

export type SecretChoice =
  | { ok: true; secret: string }
  | { ok: false; status: 400 | 503; body: string };

export function eventMode(raw: string): WebhookEventMode | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const livemode = (parsed as { livemode?: unknown } | null)?.livemode;
  if (livemode === true) return "live";
  if (livemode === false) return "test";
  return null;
}

export function secretForEvent(raw: string, secrets: WebhookSecrets): SecretChoice {
  const mode = eventMode(raw);
  if (mode === null) return { ok: false, status: 400, body: "invalid signature" };
  if (mode === "live") {
    if (!secrets.live.startsWith("whsec_")) return { ok: false, status: 503, body: "webhook not configured" };
    return { ok: true, secret: secrets.live };
  }
  if (!secrets.test.startsWith("whsec_")) return { ok: false, status: 400, body: "invalid signature" };
  return { ok: true, secret: secrets.test };
}
