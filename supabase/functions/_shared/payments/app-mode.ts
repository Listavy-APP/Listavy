// App-payment key and mode rule. Pure: no Deno or npm imports, so the domain tests can run under Node.
// One rule for every app-payment function (checkout, portals, refunds, release, close). The mode follows the key.
//
//   sk_test_ → mode "test". Sandbox behavior, as today.
//   sk_live_ → mode "live". Real money.
//   anything else (empty, restricted, malformed) → refuse (503 "Pagos no disponibles.").
//
// The caller reads STRIPE_SECRET_KEY and passes it in. Every stamp or filter that records the mode
// (stripe_mode, Stripe Customer lookups) must use the returned mode, never a literal.
// Restricted keys (rk_live_) are refused here on purpose: app payments do not use Money Management.

export type AppMode = "live" | "test";

export type AppKeyResolution =
  | { ok: true; key: string; mode: AppMode }
  | { ok: false; reason: "missing" | "unsupported_prefix" };

export function resolveAppStripeKey(secret: string | null | undefined): AppKeyResolution {
  const key = secret ?? "";
  if (key === "") return { ok: false, reason: "missing" };
  if (key.startsWith("sk_test_")) return { ok: true, key, mode: "test" };
  if (key.startsWith("sk_live_")) return { ok: true, key, mode: "live" };
  return { ok: false, reason: "unsupported_prefix" };
}
