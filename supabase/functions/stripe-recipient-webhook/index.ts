import { createClient } from "npm:@supabase/supabase-js@2";
import { signatureValid } from "../_shared/payments/stripe.ts";
import { globalPayoutsOn, syncRecipient } from "../_shared/payments/recipient-sync.ts";

// Stripe v2 events for recipient accounts. Verifies the signature, then re-reads the recipient from Stripe.
// Events are thin: they name the account, and the status comes from a fresh retrieve.
// Needs its own endpoint and secret (STRIPE_RECIPIENT_WEBHOOK_SECRET), configured in the Stripe dashboard.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const RELEVANT = /^v2\.core\.account(_link)?[\[.]/;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  const secret = Deno.env.get("STRIPE_RECIPIENT_WEBHOOK_SECRET") ?? "";
  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  if (!secret.startsWith("whsec_") || !stripeKey.startsWith("sk_test_")) return new Response("not configured", { status: 503 });

  const raw = await req.text();
  if (!(await signatureValid(raw, req.headers.get("stripe-signature") ?? "", secret, Date.now() / 1000))) {
    return new Response("invalid signature", { status: 400 });
  }

  const event = JSON.parse(raw) as { id?: string; type?: string; related_object?: { id?: string }; data?: { object?: { id?: string } } };
  if (!event.type || !RELEVANT.test(event.type)) return json({ received: true, ignored: event.type ?? null });

  const accountId = event.related_object?.id ?? event.data?.object?.id ?? null;
  if (!accountId || !accountId.startsWith("acct_")) return json({ received: true, ignored: "no account" });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  if (!(await globalPayoutsOn(admin))) return json({ received: true, ignored: "flag off" });

  const synced = await syncRecipient(admin, { secretKey: stripeKey }, accountId);
  return json({ received: true, status: synced?.status ?? null });
});
