// Stuck PayoutIntent decisions (policy 5, 2026-12-23). Pure: no Stripe calls, no Deno APIs, so Node tests can import it.
// A cancel is cleanup of a stuck intent. It is never a re-attempt: the batch fails, its items are held, and an admin decides.

export const STUCK_AFTER_HOURS = 24;

/** True when a batch's last change is older than the stuck window. */
export function isStuck(updatedAt: string, now: Date): boolean {
  const t = new Date(updatedAt).getTime();
  return Number.isFinite(t) && now.getTime() - t > STUCK_AFTER_HOURS * 3_600_000;
}

/** Cancel only an intent that Stripe reports as requires_action. Anything else is left alone. */
export function stuckIntentAction(intentStatus: string | null | undefined): "cancel" | "skip" {
  return intentStatus === "requires_action" ? "cancel" : "skip";
}

/**
 * What to do after a cancel attempt. A refused cancel (not_cancelable) escalates to admin and is not retried,
 * so the runner never loops on it. Any other error is retried on the next run.
 */
export function cancelOutcome(result: "canceled" | "not_cancelable" | "error"): "fail_batch" | "escalate" | "retry_next_run" {
  if (result === "canceled") return "fail_batch";
  if (result === "not_cancelable") return "escalate";
  return "retry_next_run";
}
