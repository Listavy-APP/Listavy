// Global Payouts batching rules (Fabian, 2026-11-19). Pure TypeScript, no Deno or npm imports, so the
// domain tests run under Node. All amounts are whole pesos (RD$) unless a name says minor.

export const BATCH_THRESHOLD_DOP = 5000; // D14: send when a pro's queue reaches RD$5,000
export const IMMEDIATE_SINGLE_DOP = 50000; // D14: a single item at or above RD$50,000 sends immediately
export const MAX_HOLD_DAYS = 30; // D5: an item held 30 days sends, even below the threshold

export type QueuedItem = { netDop: number; queuedAt: Date };

export type SendReason = "threshold" | "single_item" | "max_hold";
export type BatchDecision = { send: false } | { send: true; reason: SendReason; totalDop: number };

/** Decides whether a pro's queued items should be sent now. Items must be net of recovery netting. */
export function decideBatch(items: QueuedItem[], now: Date): BatchDecision {
  if (items.length === 0) return { send: false };
  const totalDop = items.reduce((sum, i) => sum + i.netDop, 0);
  if (totalDop <= 0) return { send: false };
  const largest = Math.max(...items.map((i) => i.netDop));
  if (largest >= IMMEDIATE_SINGLE_DOP) return { send: true, reason: "single_item", totalDop };
  if (totalDop >= BATCH_THRESHOLD_DOP) return { send: true, reason: "threshold", totalDop };
  const oldest = Math.min(...items.map((i) => i.queuedAt.getTime()));
  if (now.getTime() - oldest >= MAX_HOLD_DAYS * 24 * 60 * 60 * 1000) return { send: true, reason: "max_hold", totalDop };
  return { send: false };
}

/** Batch states from payout_batches.status (migration 0126). */
export type BatchStatus = "quoted" | "needs_funding" | "pending" | "paid" | "failed" | "returned" | "canceled";

/**
 * A clawback on a queued item, routed by where the item sits.
 * - not_sent: the item's batch has not reached Stripe, or the batch failed or returned. Pull the item out
 *   and re-quote the batch without it (or cancel the batch if it was the only item).
 * - negative_item: the batch was sent (pending or paid). Record a negative queue item netted against the
 *   pro's next payout, the same recovery model used today.
 */
export function routeClawback(batchStatus: BatchStatus | null): "not_sent" | "negative_item" {
  if (batchStatus === "pending" || batchStatus === "paid") return "negative_item";
  return "not_sent";
}

/** Stripe Idempotency-Key for a batch. Derived from the batch row id, created before any Stripe call. */
export function payoutBatchIdempotencyKey(batchId: string): string {
  return `payout-batch-${batchId}`;
}

export type FundingCheck = { ok: true } | { ok: false; shortfallDop: number };

/**
 * Checks the Treasury financial account before a batch is quoted. An underfunded account does not retry:
 * the batch moves to needs_funding and waits for a manual funding step (Fabian's approval, dashboard).
 */
export function checkFunding(availableDop: number, requiredDop: number): FundingCheck {
  if (availableDop >= requiredDop) return { ok: true };
  return { ok: false, shortfallDop: requiredDop - availableDop };
}
