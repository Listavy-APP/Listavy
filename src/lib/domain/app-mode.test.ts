import assert from "node:assert/strict";
import { resolveAppStripeKey } from "../../../supabase/functions/_shared/payments/app-mode.ts";

// Test key → test mode.
const t = resolveAppStripeKey("sk_test_abc123");
assert.equal(t.ok, true);
if (t.ok) {
  assert.equal(t.mode, "test");
  assert.equal(t.key, "sk_test_abc123");
}

// Live full-access key → live mode.
const l = resolveAppStripeKey("sk_live_abc123");
assert.equal(l.ok, true);
if (l.ok) {
  assert.equal(l.mode, "live");
  assert.equal(l.key, "sk_live_abc123");
}

// Restricted live key is refused: app payments need a full-access key.
assert.deepEqual(resolveAppStripeKey("rk_live_abc123"), { ok: false, reason: "unsupported_prefix" });

// Garbage and publishable keys are refused.
assert.deepEqual(resolveAppStripeKey("pk_live_abc123"), { ok: false, reason: "unsupported_prefix" });
assert.deepEqual(resolveAppStripeKey("whsec_abc123"), { ok: false, reason: "unsupported_prefix" });
assert.deepEqual(resolveAppStripeKey("garbage"), { ok: false, reason: "unsupported_prefix" });

// Missing or empty is refused.
assert.deepEqual(resolveAppStripeKey(""), { ok: false, reason: "missing" });
assert.deepEqual(resolveAppStripeKey(null), { ok: false, reason: "missing" });
assert.deepEqual(resolveAppStripeKey(undefined), { ok: false, reason: "missing" });

// Case sensitive: an upper-case prefix is not a key we accept.
assert.equal(resolveAppStripeKey("SK_LIVE_abc").ok, false);

console.log("app-mode tests passed");
