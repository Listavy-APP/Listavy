import { createClient } from "npm:@supabase/supabase-js@2";
import {
  checkFunding, decideBatch, payoutBatchIdempotencyKey, availableMinorFrom, batchStatusFromIntent,
  sumEstimatedFeesMinor, parseFxRate, fundingRequiredMinor, NOT_CANCELABLE_CODE, cancelSweepDecision,
} from "../_shared/payments/payout-batching.ts";
import { resolvePayoutKey, financialAccountMatchesMode } from "../_shared/payments/payout-mode.ts";
import {
  createPayoutIntent, confirmPayoutIntent, cancelPayoutIntent, retrievePayoutIntent, retrieveFinancialAccount, pick,
} from "../_shared/payments/payouts.ts";
import { StripeV2Error } from "../_shared/payments/recipient.ts";
import { cancelOutcome, isStuck, stuckIntentAction } from "../_shared/payments/payout-stuck.ts";

// Sends queued Global Payouts. Runs only when global_payouts_sending_enabled is true (default OFF).
// Per batch: quote (create, manual) → store the quote → funding check against the quoted debit → confirm.
// Each step is idempotent: the batch id is the key, so a re-run never creates a second payout.
// Scheduling: pg_cron every 15 minutes, same secret as release-payments. Nothing runs while the flag is OFF.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Summary = { pro_id: string; result: string; batch_id?: string; detail?: string };
type Admin = ReturnType<typeof createClient>;
type Cfg = { secretKey: string };

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  // Key rule (payout-mode.ts): live key when set, else sandbox key, else platform key as test.
  const resolved = resolvePayoutKey({
    live: Deno.env.get("STRIPE_PAYOUTS_LIVE_KEY"),
    test: Deno.env.get("STRIPE_PAYOUTS_SANDBOX_KEY") || Deno.env.get("STRIPE_SECRET_KEY"),
  });
  if (!resolved.ok) return json({ error: "Pagos no disponibles." }, 503);
  const financialAccount = Deno.env.get("PAYOUTS_FINANCIAL_ACCOUNT_ID") ?? "";
  if (!financialAccount.startsWith("fa_")) return json({ error: "Cuenta de envío no configurada." }, 503);

  // Live only: the financial account must be a live account. A test account with a live key refuses to run.
  if (resolved.mode === "live") {
    let account: Record<string, unknown>;
    try {
      account = await retrieveFinancialAccount({ secretKey: resolved.key }, financialAccount);
    } catch {
      return json({ error: "Cuenta de envío no verificada." }, 503);
    }
    if (!financialAccountMatchesMode(account, "live")) {
      return json({ error: "Cuenta de envío no coincide con el modo en vivo." }, 503);
    }
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: allowed } = await admin.rpc("verify_release_secret", { p_secret: req.headers.get("x-release-secret") ?? "" });
  if (allowed !== true) return json({ error: "No autorizado." }, 401);

  const { data: flag } = await admin.from("platform_settings").select("value").eq("key", "global_payouts_sending_enabled").maybeSingle();
  if ((flag?.value as { enabled?: boolean } | undefined)?.enabled !== true) return json({ skipped: "sending_off" });

  const cfg: Cfg = { secretKey: resolved.key };
  const results: Summary[] = [];

  // 0. Sweep: batches canceled from SQL (dispute clawback) may still hold an unconfirmed Stripe PayoutIntent.
  // SQL cannot call Stripe, so the runner cancels it here. The payout_intent_id is cleared only after Stripe
  // accepts the cancel. A failed cancel stays in place and is retried on the next run (one attempt per run).
  const { data: dangling } = await admin.from("payout_batches").select("id, pro_id, payout_intent_id")
    .eq("status", "canceled").not("payout_intent_id", "is", null).is("outbound_payment_id", null).limit(20);
  for (const b of dangling ?? []) {
    const batchId = b.id as string;
    const piId = b.payout_intent_id as string;
    try {
      let decision: { clear: boolean; result: string } = { clear: true, result: "intent_canceled" };
      try {
        await cancelPayoutIntent(cfg, piId, `payout-batch-${batchId}:cancel`);
      } catch (cancelErr) {
        if (!(cancelErr instanceof StripeV2Error && cancelErr.code === NOT_CANCELABLE_CODE)) throw cancelErr;
        // The code covers both already-canceled and already-posted. Retrieve the intent before deciding.
        const current = await retrievePayoutIntent(cfg, piId);
        decision = cancelSweepDecision(typeof current.status === "string" ? current.status : null);
        if (!decision.clear) {
          // Dispute-vs-confirm race: money may have moved. Leave the link and the batch for manual handling.
          results.push({ pro_id: b.pro_id as string, result: decision.result, batch_id: batchId,
            detail: `intent_status:${String(current.status ?? "unknown")}` });
          continue;
        }
      }
      if (decision.clear) {
        const { error: clearErr } = await admin.from("payout_batches").update({ payout_intent_id: null })
          .eq("id", batchId).eq("status", "canceled");
        if (clearErr) throw new Error(clearErr.message);
      }
      results.push({ pro_id: b.pro_id as string, result: decision.result, batch_id: batchId });
    } catch (e) {
      results.push({ pro_id: b.pro_id as string, result: "cancel_failed", batch_id: batchId, detail: errText(e) });
    }
  }

  // 0b. Stuck intents (policy 5): a batch quoted for more than 24h whose PayoutIntent Stripe reports as
  // requires_action is canceled, and the batch fails (the pro is notified, items are held for admin).
  // A refused cancel escalates once and is not retried. Other errors retry on the next run.
  const { data: quoted } = await admin.from("payout_batches").select("id, pro_id, updated_at, payout_intent_id")
    .eq("status", "quoted").not("payout_intent_id", "is", null).limit(5);
  for (const b of quoted ?? []) {
    if (!isStuck(b.updated_at as string, new Date())) continue;
    const batchId = b.id as string;
    const piId = b.payout_intent_id as string;
    try {
      const current = await retrievePayoutIntent(cfg, piId);
      if (stuckIntentAction(typeof current.status === "string" ? current.status : null) !== "cancel") continue;
      let outcome: "canceled" | "not_cancelable" | "error" = "canceled";
      try {
        await cancelPayoutIntent(cfg, piId, `payout-batch-${batchId}:stuck-cancel`);
      } catch (cancelErr) {
        outcome = cancelErr instanceof StripeV2Error && cancelErr.code === NOT_CANCELABLE_CODE ? "not_cancelable" : "error";
        if (outcome === "error") throw cancelErr;
      }
      const next = cancelOutcome(outcome);
      if (next === "escalate") {
        await admin.rpc("payout_record_escalation", { p_batch: batchId, p_reason: "intent_not_cancelable", p_details: {} });
        results.push({ pro_id: b.pro_id as string, result: "stuck_escalated", batch_id: batchId, detail: "intent_not_cancelable" });
      } else {
        await setStatus(admin, batchId, "failed", { failure_reason: "stuck_requires_action" });
        results.push({ pro_id: b.pro_id as string, result: "stuck_canceled", batch_id: batchId });
      }
    } catch (e) {
      results.push({ pro_id: b.pro_id as string, result: "stuck_error", batch_id: batchId, detail: errText(e) });
    }
  }

  // 1. Batches waiting for funding: re-check and confirm. One attempt per run, never a loop.
  const { data: waiting } = await admin.from("payout_batches").select("id, pro_id, payout_intent_id")
    .eq("status", "needs_funding").not("payout_intent_id", "is", null).limit(20);
  for (const b of waiting ?? []) {
    try {
      results.push(await finishBatch(admin, cfg, financialAccount, b.id as string, b.pro_id as string, b.payout_intent_id as string, true));
    } catch (e) {
      results.push({ pro_id: b.pro_id as string, result: "error", batch_id: b.id as string, detail: errText(e) });
    }
  }

  // 2. Pros with open queue items.
  const { data: open } = await admin.from("payout_queue_items").select("pro_id")
    .is("batch_id", null).is("pulled_at", null).limit(500);
  const pros = [...new Set((open ?? []).map((r) => r.pro_id as string))].slice(0, 20);

  for (const proId of pros) {
    try {
      const { data: items } = await admin.from("payout_queue_items").select("amount_dop, queued_at")
        .eq("pro_id", proId).is("batch_id", null).is("pulled_at", null);
      const decision = decideBatch(
        (items ?? []).map((i) => ({ netDop: Number(i.amount_dop), queuedAt: new Date(i.queued_at as string) })),
        new Date(),
      );
      if (!decision.send) { results.push({ pro_id: proId, result: "held" }); continue; }

      const { data: opened, error: openErr } = await admin.rpc("open_payout_batch", { p_pro: proId });
      if (openErr) throw new Error(openErr.message);
      const batch = Array.isArray(opened) ? opened[0] : opened;
      if (!batch?.new_batch_id) { results.push({ pro_id: proId, result: "nothing_open" }); continue; }

      const { data: rec } = await admin.from("pro_payout_recipients").select("recipient_account_id, status")
        .eq("pro_id", proId).maybeSingle();
      if (!rec || rec.status !== "ready") {
        await setStatus(admin, batch.new_batch_id, "failed", { failure_reason: "recipient_not_ready" });
        results.push({ pro_id: proId, result: "failed", batch_id: batch.new_batch_id, detail: "recipient_not_ready" });
        continue;
      }

      results.push(await quoteBatch(admin, cfg, financialAccount, batch.new_batch_id, proId,
        rec.recipient_account_id as string, Number(batch.new_total_dop)));
    } catch (e) {
      results.push({ pro_id: proId, result: "error", detail: errText(e) });
    }
  }
  // 3. Escalation scan (Part B): unresolved failed/returned batches and stale pending batches. Idempotent in SQL.
  const { data: escalations, error: scanErr } = await admin.rpc("payout_escalation_scan", { p_now: new Date().toISOString() });
  return json({ results, escalations: scanErr ? `error: ${scanErr.message}` : Number(escalations ?? 0) });
});

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function setStatus(admin: Admin, batchId: string, status: string, fields: Record<string, unknown>) {
  const { error } = await admin.rpc("set_payout_batch_status", { p_batch: batchId, p_status: status, p_fields: fields });
  if (error) throw new Error(error.message);
}

async function quoteBatch(
  admin: Admin, cfg: Cfg, fa: string, batchId: string, proId: string, recipientId: string, totalDop: number,
): Promise<Summary> {
  let pi: Record<string, unknown>;
  try {
    pi = await createPayoutIntent(cfg, {
      from: { financial_account: fa, currency: "usd" },
      to: { recipient: recipientId },
      amount: { value: totalDop * 100, currency: "dop" },
      confirmation_method: "manual",
    }, payoutBatchIdempotencyKey(batchId));
  } catch (e) {
    const code = e instanceof StripeV2Error ? (e.code ?? "create_failed") : "create_failed";
    await setStatus(admin, batchId, "failed", { failure_reason: code });
    return { pro_id: proId, result: "failed", batch_id: batchId, detail: code };
  }
  const piId = String(pi.id);
  await setStatus(admin, batchId, "quoted", quoteFields(pi, piId));
  return finishBatch(admin, cfg, fa, batchId, proId, piId, false);
}

/** Store the quote fields from the object Stripe returned. Missing fields stay unset. `raw` keeps everything. */
function quoteFields(pi: Record<string, unknown>, piId: string): Record<string, unknown> {
  const lock = pick(pi, "fx_quote.lock_expires_at");
  const rate = parseFxRate(pick(pi, "fx_quote.rates"), "usd");
  const credited = pick(pi, "to.credited.value");
  const fees = sumEstimatedFeesMinor(pick(pi, "estimated_fees"));
  return {
    payout_intent_id: piId,
    raw: pi,
    ...(typeof lock === "string" ? { fx_lock_expires_at: lock } : {}),
    ...(rate !== null ? { fx_rate: rate } : {}),
    ...(fees !== null ? { estimated_fee_minor: fees } : {}),
    ...(typeof credited === "number" ? { dop_amount: credited } : {}),
  };
}

/** Funding check against the quoted debit, then confirm. A fresh quote is taken once if the FX lock expired. */
async function finishBatch(
  admin: Admin, cfg: Cfg, fa: string, batchId: string, proId: string, piId: string, retry: boolean,
): Promise<Summary> {
  const pi = await retrievePayoutIntent(cfg, piId);
  const debitedRaw = pick(pi, "from.debited.value");
  const debited = typeof debitedRaw === "number" ? debitedRaw : NaN;

  // The quoted debit excludes fees. Funding must cover the debit plus every estimated fee, or a live batch
  // can confirm and then fail at posting. Unknown fees fail safe to needs_funding.
  const feesMinor = sumEstimatedFeesMinor(pick(pi, "estimated_fees"));
  const account = await retrieveFinancialAccount(cfg, fa);
  const available = availableMinorFrom(account, "usd");
  const required = feesMinor === null || !Number.isFinite(debited) ? NaN : fundingRequiredMinor(debited, feesMinor);
  if (available === null || !Number.isFinite(required) || !checkFunding(available, required).ok) {
    await setStatus(admin, batchId, "needs_funding", { failure_reason: "underfunded_or_unknown_balance", raw: pi, payout_intent_id: piId });
    return { pro_id: proId, result: "needs_funding", batch_id: batchId };
  }

  try {
    const confirmed = await confirmPayoutIntent(cfg, piId, `payout-batch-${batchId}:confirm`);
    const outbound = pick(confirmed, "latest_payout.outbound_payment");
    const mapped = batchStatusFromIntent({ status: String(confirmed.status) }) ?? { status: "pending" };
    await setStatus(admin, batchId, mapped.status, {
      raw: confirmed,
      payout_intent_id: piId,
      ...(typeof outbound === "string" ? { outbound_payment_id: outbound } : {}),
    });
    return { pro_id: proId, result: mapped.status, batch_id: batchId };
  } catch (e) {
    const code = e instanceof StripeV2Error ? e.code : null;
    if (code === "payout_intent_fx_quote_expired" && !retry) {
      // The quote is stale. Create one fresh PayoutIntent under a new key and run the same steps once.
      const fresh = await createPayoutIntent(cfg, {
        from: { financial_account: fa, currency: "usd" },
        to: { recipient: pick(pi, "to.recipient") },
        amount: { value: pick(pi, "amount.value"), currency: "dop" },
        confirmation_method: "manual",
      }, `payout-batch-${batchId}:retry`);
      const freshId = String(fresh.id);
      await setStatus(admin, batchId, "quoted", quoteFields(fresh, freshId));
      return finishBatch(admin, cfg, fa, batchId, proId, freshId, true);
    }
    await setStatus(admin, batchId, "failed", { failure_reason: code ?? "confirm_failed" });
    return { pro_id: proId, result: "failed", batch_id: batchId, detail: code ?? "confirm_failed" };
  }
}
