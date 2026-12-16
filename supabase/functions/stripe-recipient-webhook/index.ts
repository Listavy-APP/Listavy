import { createClient } from "npm:@supabase/supabase-js@2";
import { signatureValid } from "../_shared/payments/stripe.ts";
import { globalPayoutsOn, syncRecipient } from "../_shared/payments/recipient-sync.ts";
import { batchStatusFromIntent, batchStatusFromOutbound } from "../_shared/payments/payout-batching.ts";
import { pick, retrieveOutboundPayment, retrievePayoutIntent } from "../_shared/payments/payouts.ts";
import { resolvePayoutKey, resolveWebhookSecret } from "../_shared/payments/payout-mode.ts";

// Stripe v2 events for recipient accounts. Verifies the signature, then re-reads the recipient from Stripe.
// Events are thin: they name the account, and the status comes from a fresh retrieve.
// Needs its own endpoint and secret (STRIPE_RECIPIENT_WEBHOOK_SECRET), configured in the Stripe dashboard.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const RELEVANT = /^v2\.(core\.account(_link)?|money_management\.(payout_intent|outbound_payment))[\[.]/;
const MONEY = /^v2\.money_management\./;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  // Secret: live secret when set, else the existing one. Key: live key when set, else the platform key as test.
  const secret = resolveWebhookSecret({
    live: Deno.env.get("STRIPE_RECIPIENT_WEBHOOK_SECRET_LIVE"),
    fallback: Deno.env.get("STRIPE_RECIPIENT_WEBHOOK_SECRET"),
  });
  const resolved = resolvePayoutKey({ live: Deno.env.get("STRIPE_PAYOUTS_LIVE_KEY"), test: Deno.env.get("STRIPE_SECRET_KEY") });
  if (!secret.startsWith("whsec_") || !resolved.ok) return new Response("not configured", { status: 503 });
  const stripeKey = resolved.key;

  const raw = await req.text();
  if (!(await signatureValid(raw, req.headers.get("stripe-signature") ?? "", secret, Date.now() / 1000))) {
    return new Response("invalid signature", { status: 400 });
  }

  const event = JSON.parse(raw) as { id?: string; type?: string; related_object?: { id?: string }; data?: { object?: { id?: string } } };
  if (!event.type || !RELEVANT.test(event.type)) return json({ received: true, ignored: event.type ?? null });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // Payout events: the object is re-read from Stripe. The payload's status is never trusted.
  if (MONEY.test(event.type)) {
    const objId = event.related_object?.id ?? event.data?.object?.id ?? null;
    if (!objId) return json({ received: true, ignored: "no object" });
    return json({ received: true, ...(await applyPayoutEvent(admin, { secretKey: stripeKey }, event.type, objId)) });
  }

  const accountId = event.related_object?.id ?? event.data?.object?.id ?? null;
  if (!accountId || !accountId.startsWith("acct_")) return json({ received: true, ignored: "no account" });

  if (!(await globalPayoutsOn(admin))) return json({ received: true, ignored: "flag off" });

  const synced = await syncRecipient(admin, { secretKey: stripeKey }, accountId);
  return json({ received: true, status: synced?.status ?? null });
});

type Admin = Parameters<typeof syncRecipient>[0];

/** Applies a PayoutIntent or OutboundPayment event to its batch. Ignores objects that are not ours. */
async function applyPayoutEvent(admin: Admin, cfg: { secretKey: string }, type: string, objId: string) {
  if (type.includes(".payout_intent.")) {
    const pi = await retrievePayoutIntent(cfg, objId);
    const { data: batch } = await admin.from("payout_batches").select("id").eq("payout_intent_id", objId).maybeSingle();
    if (!batch) return { ignored: "no batch" };
    const mapped = batchStatusFromIntent({
      status: String(pi.status),
      nextActionType: (pick(pi, "next_action.type") as string | undefined) ?? null,
      failureReason: (pick(pi, "next_action.handle_failure.failure_reason") as string | undefined) ?? null,
    });
    const outbound = pick(pi, "latest_payout.outbound_payment");
    const fields = {
      raw: pi,
      ...(mapped?.reason ? { failure_reason: mapped.reason } : {}),
      ...(typeof outbound === "string" ? { outbound_payment_id: outbound } : {}),
    };
    if (!mapped) return { status: null }; // no batch change; the status is never overwritten here
    const { error } = await admin.rpc("set_payout_batch_status", { p_batch: batch.id, p_status: mapped.status, p_fields: fields });
    if (error) throw new Error(error.message);
    return { status: mapped.status };
  }

  const op = await retrieveOutboundPayment(cfg, objId);
  const mapped = batchStatusFromOutbound({ status: String(op.status) });
  const { data: batch } = await admin.from("payout_batches").select("id").eq("outbound_payment_id", objId).maybeSingle();
  if (!batch || !mapped) return { ignored: batch ? "no change" : "no batch" };
  const { error } = await admin.rpc("set_payout_batch_status", { p_batch: batch.id, p_status: mapped.status, p_fields: { raw: op } });
  if (error) throw new Error(error.message);
  return { status: mapped.status };
}
