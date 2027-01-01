import { createClient } from "npm:@supabase/supabase-js@2";
import { providerFor } from "../_shared/payments/provider.ts";
import { secretForEvent } from "../_shared/payments/webhook-mode.ts";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  // Each endpoint signs with its own secret: live events verify with STRIPE_WEBHOOK_SECRET, test events with STRIPE_WEBHOOK_SECRET_TEST.
  const raw = await req.text();
  const choice = secretForEvent(raw, {
    live: Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "",
    test: Deno.env.get("STRIPE_WEBHOOK_SECRET_TEST") ?? "",
  });
  if (!choice.ok) return new Response(choice.body, { status: choice.status });

  // The provider verifies the signature and normalizes the event. This function never parses provider payloads.
  const provider = providerFor("stripe", { stripeSecretKey: "", stripeWebhookSecret: choice.secret });
  const result = await provider.verifyWebhook(raw, req.headers);

  if (result.kind === "invalid") return new Response("invalid signature", { status: 400 });
  if (result.kind === "ignored") return json({ received: true, ignored: result.reason });
  if (result.kind === "pending") return json({ received: true, pending: true });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  if (result.kind === "pro_plan") {
    const pp = result.event;
    const { data: planData, error: planError } = await admin.rpc("apply_pro_plan_event", {
      p_event_id: pp.eventId,
      p_event_type: pp.eventType,
      p_livemode: pp.livemode,
      p_kind: pp.kind,
      p_pro: pp.proId,
      p_subscription_id: pp.subscriptionId,
      p_invoice_id: pp.invoiceId,
      p_period_end: pp.periodEnd,
      p_amount_dop: pp.amountDop,
      p_amount_minor: pp.amountMinor,
      p_amount_paid_minor: pp.amountPaidMinor,
      p_fx: pp.fx,
    });
    // A 500 makes Stripe retry. The RPC rolls back on any failure, so a retry is safe.
    if (planError) return new Response(planError.message, { status: 500 });
    return json({ received: true, result: planData });
  }

  if (result.kind === "boost") {
    const b = result.event;
    const { data: boostData, error: boostError } = await admin.rpc("apply_boost_checkout", {
      p_event_id: b.eventId,
      p_event_type: b.eventType,
      p_livemode: b.livemode,
      p_pro: b.proId,
      p_session_id: b.providerRef,
      p_payment_intent_id: b.paymentRef,
      p_duration_days: b.durationDays,
      p_amount_dop: b.amountDop,
      p_amount_minor: b.amountMinor,
      p_fx: b.fx,
    });
    if (boostError) return new Response(boostError.message, { status: 500 });
    return json({ received: true, result: boostData });
  }

  const e = result.event;
  const { data, error } = await admin.rpc("apply_stripe_checkout", {
    p_event_id: e.eventId,
    p_event_type: e.eventType,
    p_livemode: e.livemode,
    p_job: e.jobId,
    p_session_id: e.providerRef,
    p_payment_intent_id: e.paymentRef,
    p_purpose: e.purpose,
    p_amount_minor: e.amountMinor,
    p_fx: e.fx,
    p_amount_dop: e.amountDop,
    p_commission_dop: e.commissionDop,
    p_pro_payout_dop: e.proPayoutDop,
    p_tip_dop: e.tipDop,
  });
  // A 500 makes Stripe retry. The apply function rolls back on any failure, so a retry is safe.
  if (error) return new Response(error.message, { status: 500 });
  return json({ received: true, result: data });
});
