import assert from "node:assert/strict";
import { cancelOutcome, isStuck, stuckIntentAction } from "../../../supabase/functions/_shared/payments/payout-stuck.ts";

const now = new Date("2026-12-23T15:00:00Z");

// Stuck window: strictly more than 24h since the batch last changed.
assert.equal(isStuck("2026-12-22T15:00:01Z", now), false, "23h59m59s is under the window");
assert.equal(isStuck("2026-12-22T14:59:59Z", now), true, "24h0m1s is over the window");
assert.equal(isStuck("2026-12-22T15:00:00Z", now), false, "exactly 24h is not stuck");
assert.equal(isStuck("2026-12-22T14:00:00Z", now), true, "25h is stuck");
assert.equal(isStuck("not-a-date", now), false, "an unreadable timestamp is never treated as stuck");

// Cancel only requires_action. Anything else is left for the normal flow.
assert.equal(stuckIntentAction("requires_action"), "cancel");
assert.equal(stuckIntentAction("pending"), "skip");
assert.equal(stuckIntentAction("posted"), "skip");
assert.equal(stuckIntentAction(null), "skip");

// Outcomes: a successful cancel fails the batch; a refused cancel escalates once; anything else retries.
assert.equal(cancelOutcome("canceled"), "fail_batch");
assert.equal(cancelOutcome("not_cancelable"), "escalate", "never retried on a refused cancel");
assert.equal(cancelOutcome("error"), "retry_next_run");
console.log("payout-stuck tests passed");
