import assert from "node:assert/strict";
import { eventMode, secretForEvent } from "../../../supabase/functions/_shared/payments/webhook-mode.ts";

const LIVE = "whsec_live_example";
const TEST = "whsec_test_example";
const live = JSON.stringify({ id: "evt_1", livemode: true });
const test = JSON.stringify({ id: "evt_2", livemode: false });

// The mode comes from the body's livemode flag.
assert.equal(eventMode(live), "live");
assert.equal(eventMode(test), "test");
assert.equal(eventMode(JSON.stringify({ id: "evt_3" })), null, "missing livemode fails closed");
assert.equal(eventMode(JSON.stringify({ livemode: "true" })), null, "non-boolean livemode fails closed");
assert.equal(eventMode("not json"), null);
assert.equal(eventMode("null"), null);

// Live events verify with the live secret, exactly as before.
assert.deepEqual(secretForEvent(live, { live: LIVE, test: TEST }), { ok: true, secret: LIVE });
// Test events verify with the test secret.
assert.deepEqual(secretForEvent(test, { live: LIVE, test: TEST }), { ok: true, secret: TEST });

// Live with no live secret: 503, unchanged from the function's current response.
assert.deepEqual(secretForEvent(live, { live: "", test: TEST }), { ok: false, status: 503, body: "webhook not configured" });
// Test with no test secret: fail closed with the 400 the function returns today.
assert.deepEqual(secretForEvent(test, { live: LIVE, test: "" }), { ok: false, status: 400, body: "invalid signature" });
// A live-only deployment never accepts a test event with the live secret.
assert.equal(secretForEvent(test, { live: LIVE, test: "" }).ok, false);
// Secrets must carry the whsec_ prefix.
assert.equal(secretForEvent(test, { live: LIVE, test: "sk_test_wrong" }).ok, false);
// Bodies without a usable mode never reach verification.
assert.deepEqual(secretForEvent("garbage", { live: LIVE, test: TEST }), { ok: false, status: 400, body: "invalid signature" });

console.log("webhook-mode tests passed");
