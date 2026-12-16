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

// ---- State mapping from Stripe objects to batch status. Pure: the caller passes fields read from a fresh retrieve. ----

export type IntentView = { status: string; nextActionType?: string | null; failureReason?: string | null };
export type OutboundView = { status: string };

/** Maps a PayoutIntent to a batch status. Returns null when the intent says nothing that changes the batch. */
export function batchStatusFromIntent(v: IntentView): { status: BatchStatus; reason?: string } | null {
  if (v.status === "canceled") return { status: "canceled" };
  if (v.status === "requires_action" && v.nextActionType === "handle_failure") {
    return { status: "failed", reason: v.failureReason ?? "handle_failure" };
  }
  if (v.status === "requires_action" && v.nextActionType === "confirm") return { status: "quoted" };
  if (v.status === "pending" || v.status === "processing" || v.status === "posted") return { status: "pending" };
  return null;
}

/** Maps an OutboundPayment (one attempt) to a batch status. Null means no change. */
export function batchStatusFromOutbound(v: OutboundView): { status: BatchStatus } | null {
  switch (v.status) {
    case "posted": return { status: "paid" };
    case "failed": return { status: "failed" };
    case "returned": return { status: "returned" };
    case "canceled": return { status: "canceled" };
    case "created":
    case "processing": return { status: "pending" };
    default: return null; // under_review and unknown states change nothing
  }
}

/**
 * Reads the available balance (minor units) of a currency from a financial account object, shape
 * balance.available.<currency>.value (Sam's sandbox probe). Returns null when the shape is not recognized.
 * The caller treats null as underfunded: fail safe, never send on an unknown balance.
 */
export function availableMinorFrom(account: Record<string, unknown>, currency: string): number | null {
  const balance = account["balance"] as Record<string, unknown> | undefined;
  const available = balance?.["available"] as Record<string, unknown> | undefined;
  const entry = available?.[currency.toLowerCase()] as Record<string, unknown> | undefined;
  const value = entry?.["value"];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// ---- Quote fields from the real PayoutIntent shape (Sam's sandbox proof, 2026-12-16). Pure and defensive. ----

/** Stripe error code for canceling an intent that is already canceled. Treated as success by the cancel sweep. */
export const NOT_CANCELABLE_CODE = "payout_intent_not_cancelable";

/** Sums estimated_fees[].amount.value (minor units). Null when the shape is not an array of valid entries. */
export function sumEstimatedFeesMinor(fees: unknown): number | null {
  if (!Array.isArray(fees)) return null;
  let total = 0;
  for (const f of fees) {
    const value = (f as { amount?: { value?: unknown } } | null)?.amount?.value;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    total += value;
  }
  return total;
}

/** Reads fx_quote.rates.<from>.exchange_rate, a string in Stripe's response, and returns it as a number. */
export function parseFxRate(rates: unknown, fromCurrency: string): number | null {
  const entry = (rates as Record<string, { exchange_rate?: unknown }> | null | undefined)?.[fromCurrency.toLowerCase()];
  const raw = entry?.exchange_rate;
  if (typeof raw !== "string") return null;
  const n = Number(raw);
  return raw.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
}

/** Total the funding must cover: the quoted debit plus every estimated fee. The quoted debit excludes fees. */
export function fundingRequiredMinor(debitedMinor: number, feesMinor: number): number {
  return debitedMinor + feesMinor;
}

/**
 * Decides the sweep outcome after payout_intent_not_cancelable. That code covers both an intent already canceled
 * and an intent already posted, so the intent is retrieved first. Only "canceled" clears the link. Anything else
 * is a conflict: the link stays and the batch is left for manual handling.
 */
export function cancelSweepDecision(intentStatus: string | null): { clear: true; result: "intent_already_canceled" } | { clear: false; result: "cancel_conflict" } {
  return intentStatus === "canceled"
    ? { clear: true, result: "intent_already_canceled" }
    : { clear: false, result: "cancel_conflict" };
}
