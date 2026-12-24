import { createClient } from "npm:@supabase/supabase-js@2";
import { providerFor } from "../_shared/payments/provider.ts";
import { isConfirmedRejection, releaseKey } from "../_shared/payments/release-key.ts";
import { resolveAppStripeKey } from "../_shared/payments/app-mode.ts";

// Pays pros 24 h after approval. Called every 15 min by pg_cron through pg_net.
// Each payment gets one provider transfer. The idempotency key is the payment id plus a key version
// (payments.release_key_version). An unknown outcome keeps the key, so a retry cannot pay twice.
// A confirmed refusal bumps the version, so the next attempt is not replayed from Stripe's cache.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const app = resolveAppStripeKey(Deno.env.get("STRIPE_SECRET_KEY"));
  if (!app.ok) return json({ error: "Pagos no disponibles." }, 503);
  const stripeKey = app.key;

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // Shared secret from pg_cron, kept in Supabase Vault. Anyone without it gets nothing.
  const { data: allowed } = await admin.rpc("verify_release_secret", {
    p_secret: req.headers.get("x-release-secret") ?? "",
  });
  if (allowed !== true) return json({ error: "No autorizado." }, 401);

  const { data: due, error } = await admin.rpc("claim_due_payments", { p_limit: 20 });
  if (error) return json({ error: error.message }, 500);

  const results: Array<{ payment_id: string; result: string; transfer_id?: string; detail?: string }> = [];
  for (const p of due ?? []) {
    try {
      // Recovery netting already ran in claim_due_payments. A zero net means the whole payout went to
      // recovery. No transfer is made, and the payment is marked released with no transfer id.
      if (Number(p.net_payout_dop) <= 0) {
        const { data: markedZero, error: zeroErr } = await admin.rpc("mark_payment_released", {
          p_payment: p.payment_id,
          p_transfer: null,
        });
        if (zeroErr) throw new Error(zeroErr.message);
        results.push({ payment_id: p.payment_id, result: String(markedZero) });
        continue;
      }

      // Global Payouts (0126): a pro with a ready recipient is queued, not paid by transfer. The queue is net of
      // recovery (net_payout_dop). Enqueue is idempotent per payment, so a retry after a failed mark cannot double-queue.
      const { data: jobRow, error: jobErr } = await admin.from("jobs").select("pro_id").eq("id", p.job_id).single();
      if (jobErr) throw new Error(jobErr.message);
      const { data: ready, error: readyErr } = await admin.rpc("pro_recipient_ready", { p_pro: jobRow.pro_id });
      if (readyErr) throw new Error(readyErr.message);
      if (ready === true) {
        const { error: enqErr } = await admin.rpc("enqueue_payout_item", {
          p_payment: p.payment_id,
          p_pro: jobRow.pro_id,
          p_net_dop: Number(p.net_payout_dop),
        });
        if (enqErr) throw new Error(enqErr.message);
        const { data: markedQ, error: markQErr } = await admin.rpc("mark_payment_released", {
          p_payment: p.payment_id,
          p_transfer: null,
        });
        if (markQErr) throw new Error(markQErr.message);
        results.push({ payment_id: p.payment_id, result: `queued:${String(markedQ)}` });
        continue;
      }

      // Connect path only: a pro with neither a ready recipient nor a Connect account cannot be paid yet.
      // Checked after Global Payouts routing so a ready-recipient pro is queued even without a Connect account.
      if (!p.pro_account_id) {
        results.push({ payment_id: p.payment_id, result: "skipped_no_account" });
        continue;
      }

      // The payment records its provider. The flow calls only the interface.
      const { data: payRow, error: payErr } = await admin
        .from("payments").select("provider, referral_discount_dop, discount_dop, release_key_version").eq("id", p.payment_id).single();
      if (payErr) throw new Error(payErr.message);
      const provider = providerFor(payRow.provider, { stripeSecretKey: stripeKey, stripeWebhookSecret: "" });

      // A normal transfer is tied to the original charge, so it does not wait on the platform balance.
      // A discounted payout (referral or promo code, 0095) is larger than the charge, so Listavy funds the
      // difference from its platform balance: no charge link for that transfer.
      const discounted = Number(payRow.referral_discount_dop ?? 0) + Number(payRow.discount_dop ?? 0) > 0;
      const chargeId = discounted ? undefined : await provider.chargeIdFor(p.payment_intent_id);

      // Look for a transfer already made for this payment before creating one. This works after the
      // provider has expired the idempotency key, and after a failed mark on an earlier run.
      let transferId = await provider.findTransfer(p.job_id, p.payment_id);
      if (!transferId) {
        // Pro's net share of the charge, in minor units, after recovery netting. Commission is what is left.
        const payoutMinor = Math.round((Number(p.amount_minor) * p.net_payout_dop) / p.amount_dop);
        const keyVersion = Number(payRow.release_key_version ?? 1);
        try {
          transferId = await provider.createTransfer({
            paymentId: p.payment_id,
            jobId: p.job_id,
            chargeId,
            destination: p.pro_account_id,
            amountMinor: payoutMinor,
            currency: provider.currency,
            idempotencyKey: releaseKey(p.payment_id, keyVersion),
          });
        } catch (createErr) {
          // Stripe refused and created no transfer. Move to a new key version so the next run is a real attempt.
          // The version bump only happens from the version this run used, so a concurrent run cannot bump twice.
          if (isConfirmedRejection(createErr)) {
            const { error: bumpErr } = await admin.rpc("bump_release_key_version", {
              p_payment: p.payment_id,
              p_from_version: keyVersion,
            });
            if (bumpErr) throw new Error(bumpErr.message);
          }
          throw createErr;
        }
      }

      const { data: marked, error: markErr } = await admin.rpc("mark_payment_released", {
        p_payment: p.payment_id,
        p_transfer: transferId,
      });
      if (markErr) throw new Error(markErr.message);
      results.push({ payment_id: p.payment_id, result: String(marked), transfer_id: transferId });
    } catch (e) {
      // The payment stays held and is retried on the next run.
      results.push({ payment_id: p.payment_id, result: "error", detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return json({ claimed: (due ?? []).length, results });
});
