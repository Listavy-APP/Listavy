// Global Payouts key and mode rule. Run with: node --experimental-strip-types src/lib/domain/payout-mode.test.ts
import assert from "node:assert/strict";
import { resolvePayoutKey, resolveWebhookSecret, financialAccountMatchesMode } from "../../../supabase/functions/_shared/payments/payout-mode.ts";

const check = (name: string, fn: () => void) => {
  fn();
  console.log(`ok - ${name}`);
};

check("no live key: today's behavior, test key resolves in test mode", () => {
  assert.deepEqual(resolvePayoutKey({ test: "sk_test_abc" }), { ok: true, key: "sk_test_abc", mode: "test" });
});
check("no live key: a non-test key is refused (503 path)", () => {
  assert.deepEqual(resolvePayoutKey({ test: "sk_live_xyz" }), { ok: false, reason: "test_key_not_test" });
});
check("no live key and no test key: refused", () => {
  assert.deepEqual(resolvePayoutKey({}), { ok: false, reason: "test_key_missing" });
  assert.deepEqual(resolvePayoutKey({ live: "", test: "" }), { ok: false, reason: "test_key_missing" });
});
check("live key set: resolves to live mode, even when a test key is also present", () => {
  assert.deepEqual(resolvePayoutKey({ live: "sk_live_abc", test: "sk_test_abc" }), { ok: true, key: "sk_live_abc", mode: "live" });
});
check("live key set to a restricted live key (rk_live_): accepted in live mode", () => {
  assert.deepEqual(resolvePayoutKey({ live: "rk_live_abc", test: "sk_test_abc" }), { ok: true, key: "rk_live_abc", mode: "live" });
});
check("live key set to a test restricted key (rk_test_): refused, never falls back to the test key", () => {
  assert.deepEqual(resolvePayoutKey({ live: "rk_test_abc", test: "sk_test_abc" }), { ok: false, reason: "live_key_not_live" });
});
check("live key set but not a live key: refused, never falls back to the test key", () => {
  assert.deepEqual(resolvePayoutKey({ live: "sk_test_abc", test: "sk_test_abc" }), { ok: false, reason: "live_key_not_live" });
});
check("webhook secret: live secret preferred, else the existing one", () => {
  assert.equal(resolveWebhookSecret({ live: "whsec_live", fallback: "whsec_old" }), "whsec_live");
  assert.equal(resolveWebhookSecret({ live: "", fallback: "whsec_old" }), "whsec_old");
  assert.equal(resolveWebhookSecret({ fallback: "whsec_old" }), "whsec_old");
  assert.equal(resolveWebhookSecret({}), "");
});
check("live key + test FA: refused", () => {
  assert.equal(financialAccountMatchesMode({ id: "fa_test_123", livemode: false }, "live"), false);
  assert.equal(financialAccountMatchesMode({ id: "fa_test_123" }, "live"), false);
});
check("live key + live FA: accepted", () => {
  assert.equal(financialAccountMatchesMode({ id: "fa_123", livemode: true }, "live"), true);
  assert.equal(financialAccountMatchesMode({ id: "fa_123" }, "live"), true, "livemode absent, id not test");
});
check("live key + FA reporting livemode false: refused", () => {
  assert.equal(financialAccountMatchesMode({ id: "fa_123", livemode: false }, "live"), false);
});
check("FA without the fa_ prefix: refused in either mode", () => {
  assert.equal(financialAccountMatchesMode({ id: "acct_1", livemode: true }, "live"), false);
  assert.equal(financialAccountMatchesMode({ id: "acct_1" }, "test"), false);
});
check("test FA matches test mode", () => {
  assert.equal(financialAccountMatchesMode({ id: "fa_test_1" }, "test"), true);
  assert.equal(financialAccountMatchesMode({ id: "fa_2", livemode: false }, "test"), true);
});
console.log("payout-mode tests passed");
