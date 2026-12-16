// Global Payouts key and mode rule. Pure: no Deno or npm imports, so the domain tests can run under Node.
// One rule for every payout function. The mode is chosen by which secret exists, never by a database flag.
//
//   live key set  → key = live key. It MUST start sk_live_ (full-access) or rk_live_ (restricted; required for
//                   v2 Money Management, since Stripe rejects full-access keys there). Anything else refuses (503).
//   live key unset → key = the caller's test key, as today. It MUST start sk_test_, else the function refuses (503).
//
// The caller passes its own test key: sandbox-first for payout-recipient and payout-runner, platform key for the webhook.

export type PayoutMode = "live" | "test";

export type PayoutKeyResolution =
  | { ok: true; key: string; mode: PayoutMode }
  | { ok: false; reason: "live_key_not_live" | "test_key_missing" | "test_key_not_test" };

export function resolvePayoutKey(env: { live?: string | null; test?: string | null }): PayoutKeyResolution {
  const live = env.live ?? "";
  if (live !== "") {
    const isLive = live.startsWith("sk_live_") || live.startsWith("rk_live_");
    return isLive ? { ok: true, key: live, mode: "live" } : { ok: false, reason: "live_key_not_live" };
  }
  const test = env.test ?? "";
  if (test === "") return { ok: false, reason: "test_key_missing" };
  return test.startsWith("sk_test_") ? { ok: true, key: test, mode: "test" } : { ok: false, reason: "test_key_not_test" };
}

/** Webhook secret: the live secret when set, else the existing one. */
export function resolveWebhookSecret(env: { live?: string | null; fallback?: string | null }): string {
  const live = env.live ?? "";
  return live !== "" ? live : (env.fallback ?? "");
}

/**
 * Whether a financial account belongs to the given mode. Test accounts carry the fa_test_ prefix or livemode false.
 * Live accounts must not carry the test prefix, and livemode, when present, must be true.
 */
export function financialAccountMatchesMode(account: { id?: unknown; livemode?: unknown }, mode: PayoutMode): boolean {
  const id = typeof account.id === "string" ? account.id : "";
  if (!id.startsWith("fa_")) return false;
  const isTestId = id.startsWith("fa_test_");
  const livemode = typeof account.livemode === "boolean" ? account.livemode : null;
  if (mode === "live") return !isTestId && livemode !== false;
  return isTestId || livemode === false;
}
