// Global Payouts batching, clawback routing, funding check. Run with: node --experimental-strip-types src/lib/domain/payout-batching.test.ts
import assert from "node:assert/strict";
import {
  decideBatch, routeClawback, payoutBatchIdempotencyKey, checkFunding,
  BATCH_THRESHOLD_DOP, IMMEDIATE_SINGLE_DOP,
} from "../../../supabase/functions/_shared/payments/payout-batching.ts";

const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { console.error(`not ok - ${name}`); throw e; }
};
const now = new Date("2026-12-16T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);

check("thresholds match Fabian's rules", () => {
  assert.equal(BATCH_THRESHOLD_DOP, 5000);
  assert.equal(IMMEDIATE_SINGLE_DOP, 50000);
});

check("empty queue sends nothing", () => {
  assert.deepEqual(decideBatch([], now), { send: false });
});

check("below threshold and recent does not send", () => {
  assert.deepEqual(decideBatch([{ netDop: 4999, queuedAt: daysAgo(1) }], now), { send: false });
});

check("total at exactly RD$5,000 sends on threshold", () => {
  const items = [{ netDop: 2500, queuedAt: daysAgo(1) }, { netDop: 2500, queuedAt: daysAgo(2) }];
  assert.deepEqual(decideBatch(items, now), { send: true, reason: "threshold", totalDop: 5000 });
});

check("a single item at RD$50,000 sends immediately, even alone", () => {
  assert.deepEqual(decideBatch([{ netDop: 50000, queuedAt: now }], now), { send: true, reason: "single_item", totalDop: 50000 });
});

check("a single item just under RD$50,000 sends on threshold, not single_item", () => {
  assert.deepEqual(decideBatch([{ netDop: 49999, queuedAt: now }], now), { send: true, reason: "threshold", totalDop: 49999 });
});

check("a single item under RD$5,000 that is recent does not send", () => {
  assert.deepEqual(decideBatch([{ netDop: 4999, queuedAt: now }], now), { send: false });
});

check("an item held 30 days sends below threshold", () => {
  assert.deepEqual(decideBatch([{ netDop: 1200, queuedAt: daysAgo(30) }], now), { send: true, reason: "max_hold", totalDop: 1200 });
});

check("an item held 29 days does not send below threshold", () => {
  assert.deepEqual(decideBatch([{ netDop: 1200, queuedAt: daysAgo(29) }], now), { send: false });
});

check("the 30-day rule uses the oldest item, not the newest", () => {
  const items = [{ netDop: 100, queuedAt: daysAgo(31) }, { netDop: 100, queuedAt: daysAgo(1) }];
  assert.equal(decideBatch(items, now).send, true);
});

check("a net total of zero or less never sends (fully recovered)", () => {
  assert.deepEqual(decideBatch([{ netDop: 0, queuedAt: daysAgo(40) }], now), { send: false });
});

check("clawback before the batch is sent pulls the item", () => {
  assert.equal(routeClawback("quoted"), "not_sent");
  assert.equal(routeClawback(null), "not_sent");
  assert.equal(routeClawback("needs_funding"), "not_sent");
  assert.equal(routeClawback("failed"), "not_sent");
  assert.equal(routeClawback("returned"), "not_sent");
});

check("clawback after the batch is sent becomes a negative item", () => {
  assert.equal(routeClawback("pending"), "negative_item");
  assert.equal(routeClawback("paid"), "negative_item");
});

check("idempotency key is stable per batch id", () => {
  assert.equal(payoutBatchIdempotencyKey("abc"), "payout-batch-abc");
  assert.equal(payoutBatchIdempotencyKey("abc"), payoutBatchIdempotencyKey("abc"));
  assert.notEqual(payoutBatchIdempotencyKey("abc"), payoutBatchIdempotencyKey("abd"));
});

check("underfunded account returns a shortfall, never a silent pass", () => {
  assert.deepEqual(checkFunding(1000, 5000), { ok: false, shortfallDop: 4000 });
});

check("exactly funded account passes", () => {
  assert.deepEqual(checkFunding(5000, 5000), { ok: true });
});

import {
  batchStatusFromIntent, batchStatusFromOutbound, availableMinorFrom,
} from "../../../supabase/functions/_shared/payments/payout-batching.ts";

check("intent pending, processing and posted keep the batch pending", () => {
  for (const s of ["pending", "processing", "posted"]) {
    assert.deepEqual(batchStatusFromIntent({ status: s }), { status: "pending" });
  }
});

check("intent requires_action with handle_failure fails the batch with its reason", () => {
  assert.deepEqual(
    batchStatusFromIntent({ status: "requires_action", nextActionType: "handle_failure", failureReason: "insufficient_funds" }),
    { status: "failed", reason: "insufficient_funds" },
  );
});

check("intent requires_action with confirm stays quoted", () => {
  assert.deepEqual(batchStatusFromIntent({ status: "requires_action", nextActionType: "confirm" }), { status: "quoted" });
});

check("unknown intent state changes nothing", () => {
  assert.equal(batchStatusFromIntent({ status: "something_new" }), null);
});

check("outbound posted is paid, failed and returned map to their own statuses", () => {
  assert.deepEqual(batchStatusFromOutbound({ status: "posted" }), { status: "paid" });
  assert.deepEqual(batchStatusFromOutbound({ status: "failed" }), { status: "failed" });
  assert.deepEqual(batchStatusFromOutbound({ status: "returned" }), { status: "returned" });
});

check("outbound under_review changes nothing", () => {
  assert.equal(batchStatusFromOutbound({ status: "under_review" }), null);
});

check("balance is read from balance.available.<currency>.value (probe shape)", () => {
  const acct = { balance: { available: { usd: { value: 12345, currency: "usd" } } } };
  assert.equal(availableMinorFrom(acct, "usd"), 12345);
});

check("an unrecognized balance shape is null (fail safe)", () => {
  assert.equal(availableMinorFrom({ balance: { cash: { usd: 12345 } } }, "usd"), null);
  assert.equal(availableMinorFrom({ balance: { available: { usd: { value: "12345" } } } }, "usd"), null);
  assert.equal(availableMinorFrom({}, "usd"), null);
});
