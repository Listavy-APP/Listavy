import { createClient } from "npm:@supabase/supabase-js@2";
import { createAccountLink, createRecipient, StripeV2Error } from "../_shared/payments/recipient.ts";
import { globalPayoutsOn, syncRecipient } from "../_shared/payments/recipient-sync.ts";
import { resolvePayoutKey } from "../_shared/payments/payout-mode.ts";

// Global Payouts recipient setup for the signed-in pro. Test mode only.
// action "start": creates the recipient if none exists, then mints a hosted collection link and returns it.
//   The browser redirects to the link in the same tab. Links expire in 5 minutes, so they are never stored or emailed.
// action "sync": reads the recipient from Stripe and returns its status and display summary.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  // Key rule (payout-mode.ts): live key when set, else sandbox key, else platform key as test.
  const resolved = resolvePayoutKey({
    live: Deno.env.get("STRIPE_PAYOUTS_LIVE_KEY"),
    test: Deno.env.get("STRIPE_PAYOUTS_SANDBOX_KEY") || Deno.env.get("STRIPE_SECRET_KEY"),
  });
  if (!resolved.ok) return json({ error: "Cobros no disponibles." }, 503);
  const stripeKey = resolved.key;

  const appUrl = Deno.env.get("APP_URL") ?? "https://listavy-listavy.vercel.app";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "No autorizado." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  if (!(await globalPayoutsOn(admin))) return json({ error: "Cobros no disponibles." }, 404);

  const { data: profile } = await admin.from("profiles").select("role, email").eq("id", user.id).maybeSingle();
  if (!profile || profile.role !== "pro") return json({ error: "No tienes un perfil de profesional." }, 403);

  const body = await req.json().catch(() => ({}));
  const cfg = { secretKey: stripeKey };

  try {
    if (body.action === "sync") {
      const { data: row } = await admin.from("pro_payout_recipients").select("recipient_account_id").eq("pro_id", user.id).maybeSingle();
      if (!row) return json({ error: "Aún no configuras tus cobros." }, 409);
      const synced = await syncRecipient(admin, cfg, row.recipient_account_id as string);
      return json({ status: synced?.status ?? null, destination: {
        bankName: synced?.destination_bank_name ?? null,
        last4: synced?.destination_last4 ?? null,
        currency: synced?.destination_currency ?? null,
      } });
    }

    if (body.action !== "start") return json({ error: "Acción no válida." }, 400);
    if (body.confirmedEmail !== true) return json({ error: "Confirma tu correo para continuar." }, 400);
    if (!profile.email) return json({ error: "Agrega tu correo antes de configurar cobros." }, 409);

    const { data: existing } = await admin.from("pro_payout_recipients").select("recipient_account_id").eq("pro_id", user.id).maybeSingle();
    let accountId = existing?.recipient_account_id as string | undefined;
    if (!accountId) {
      // Idempotency key per pro: a retry after a lost response returns the same recipient.
      accountId = await createRecipient(cfg, {
        email: profile.email as string,
        displayName: (profile.email as string).split("@")[0],
        idempotencyKey: `pro-recipient-${user.id}`,
      });
      const { error: insErr } = await admin.from("pro_payout_recipients").upsert(
        { pro_id: user.id, recipient_account_id: accountId, status: "missing_information" },
        { onConflict: "pro_id", ignoreDuplicates: true },
      );
      if (insErr) throw new Error(insErr.message);
      const { data: stored } = await admin.from("pro_payout_recipients").select("recipient_account_id").eq("pro_id", user.id).maybeSingle();
      accountId = (stored?.recipient_account_id as string | undefined) ?? accountId;
    }

    const link = await createAccountLink(cfg, {
      accountId,
      returnUrl: `${appUrl}/pro/pagos/cobros?estado=retorno`,
      refreshUrl: `${appUrl}/pro/pagos/cobros?reanudar=1`,
    });
    return json({ url: link.url, expiresAt: link.expiresAt });
  } catch (e) {
    const detail = e instanceof StripeV2Error ? { code: e.code, status: e.status } : null;
    return json({ error: "No pudimos abrir la configuración de cobros.", detail, message: e instanceof Error ? e.message : null }, 502);
  }
});
