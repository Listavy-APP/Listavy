import { createClient } from "npm:@supabase/supabase-js@2";
import { splitPayment } from "./commission.ts";
import { providerFor } from "../_shared/payments/provider.ts";
import { ensureClientCustomer } from "../_shared/payments/client-customer.ts";
import { resolveAppStripeKey } from "../_shared/payments/app-mode.ts";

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

  const app = resolveAppStripeKey(Deno.env.get("STRIPE_SECRET_KEY"));
  if (!app.ok) return json({ error: "Pagos no disponibles." }, 503);
  const stripeKey = app.key;
  const appUrl = Deno.env.get("APP_URL") ?? "https://listavy-listavy.vercel.app";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // The caller must be signed in. The JWT identifies them.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "No autorizado." }, 401);

  const body = await req.json().catch(() => null);
  const jobId = body?.job_id;
  if (typeof jobId !== "string") return json({ error: "Falta el trabajo." }, 400);
  // Optional tip in whole pesos. Absent means no tip. Validated against the job amount below.
  const tipRaw = body?.tip_dop ?? 0;
  if (typeof tipRaw !== "number" || !Number.isInteger(tipRaw) || tipRaw < 0) {
    return json({ error: "La propina debe ser un número entero de pesos." }, 400);
  }

  // Optional promo code (0095). Applied only when the client taps Pagar with a code they previewed.
  const promoRaw = body?.promo_code;
  if (promoRaw !== undefined && promoRaw !== null && typeof promoRaw !== "string") {
    return json({ error: "El código no es válido." }, 400);
  }
  const promoCode = typeof promoRaw === "string" && promoRaw.trim() !== "" ? promoRaw.trim() : null;

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: job } = await admin
    .from("jobs")
    .select("id, homeowner_id, pro_id, trade, status, payment_status, job_type, approved_quote_id, credit_from_job_id, fx_rate_dop_per_usd, payment_provider, urgent, urgent_fee_dop")
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return json({ error: "Trabajo no encontrado." }, 404);
  if (job.homeowner_id !== user.id) return json({ error: "No autorizado." }, 403);
  if (job.status !== "accepted" || job.payment_status !== "unpaid") {
    return json({ error: "El trabajo no está listo para pago." }, 409);
  }
  if (!job.approved_quote_id) return json({ error: "El trabajo no tiene cotización aprobada." }, 409);

  const { data: quote } = await admin.from("quotes").select("amount_dop").eq("id", job.approved_quote_id).single();
  const quoteDop: number = quote.amount_dop;

  // Diagnostic credit (D13): a repair is charged the quote minus the paid diagnostic.
  let creditDop = 0;
  if (job.credit_from_job_id) {
    const { data: credit } = await admin
      .from("payments")
      .select("amount_dop")
      .eq("job_id", job.credit_from_job_id)
      .eq("purpose", "diagnostic")
      .in("status", ["held", "released"])
      .limit(1)
      .maybeSingle();
    if (!credit) return json({ error: "El diagnóstico no tiene pago registrado." }, 409);
    creditDop = credit.amount_dop;
  }

  const isDiagnostic = job.job_type === "diagnostic";

  const { data: pro } = await admin.from("pros").select("plan, pro_free_until").eq("id", job.pro_id).single();
  // A free Pro month (referral reward) counts as the Pro plan for commission.
  const freeProActive = pro.pro_free_until != null && new Date(pro.pro_free_until) > new Date();
  const proPlan = pro.plan === "pro" || freeProActive ? "pro" : "free";

  // Referral discount (Invita y gana). Reserved for this job, so two jobs cannot share one reward.
  // Returns 0 while the program is off.
  const beforeReferralDop = isDiagnostic ? quoteDop : Math.max(0, quoteDop - creditDop);
  // A promo code and the referral discount never apply to the same job (0095). With a code, the code
  // reserves and the referral is not reserved. Without one, any earlier promo reservation for this job is released.
  let discountDop = 0;
  let promoDop = 0;
  let promoReserved = false;
  if (promoCode) {
    const { data: promoData, error: promoErr } = await admin.rpc("reserve_promo_code", {
      p_job: job.id,
      p_client: user.id,
      p_code: promoCode,
    });
    // The database raises the Spanish reason (not found, expired, limit, stacking, amount too small, and so on).
    if (promoErr) return json({ error: promoErr.message }, 400);
    promoDop = Number(promoData.discount_dop);
    promoReserved = true;
  } else {
    await admin.rpc("release_promo_reservation", { p_job: job.id });
    const { data: discountData, error: discountErr } = await admin.rpc("reserve_referral_discount", {
      p_job: job.id,
      p_quote: quoteDop,
      p_before: beforeReferralDop,
    });
    if (discountErr) return json({ error: "No se pudo revisar el descuento de referido." }, 502);
    discountDop = Number(discountData ?? 0);
  }

  let split;
  try {
    split = splitPayment({
      quoteDop,
      creditDop,
      tipDop: tipRaw,
      kind: isDiagnostic ? "diagnostic" : "repair",
      plan: proPlan,
      discountDop,
      promoDiscountDop: promoDop,
      // Urgent fee (0117): from the job snapshot. Added on top of the charged part, never commissioned.
      urgentFeeDop: job.urgent ? Number(job.urgent_fee_dop ?? 0) : 0,
    });
  } catch (e) {
    await admin.rpc("release_referral_reservation", { p_job: job.id });
    if (promoReserved) await admin.rpc("release_promo_reservation", { p_job: job.id });
    return json({ error: e instanceof Error ? e.message : "No se pudo calcular el pago." }, 400);
  }

  const fx = Number(job.fx_rate_dop_per_usd);
  const provider = providerFor(job.payment_provider, { stripeSecretKey: stripeKey, stripeWebhookSecret: "" });
  const amountMinor = Math.round((split.amountDop * 100) / fx);

  let session;
  try {
    // One Stripe Customer per client, created here on first payment. Never at signup.
    const customerId = await ensureClientCustomer(
      {
        mode: app.mode, // sk_test_ → "test", sk_live_ → "live" (app-mode.ts)
        findStored: async (profileId, mode) => {
          const { data } = await admin
            .from("client_stripe_customers")
            .select("stripe_customer_id")
            .eq("profile_id", profileId)
            .eq("stripe_mode", mode)
            .maybeSingle();
          return data?.stripe_customer_id ?? null;
        },
        createCustomer: (input) => provider.createCustomer(input),
        storeIfAbsent: async (profileId, mode, customer) => {
          const { data: inserted } = await admin
            .from("client_stripe_customers")
            .upsert({ profile_id: profileId, stripe_mode: mode, stripe_customer_id: customer }, {
              onConflict: "profile_id,stripe_mode",
              ignoreDuplicates: true,
            })
            .select("stripe_customer_id");
          if (inserted && inserted.length > 0) return inserted[0].stripe_customer_id;
          const { data: winner, error: winnerErr } = await admin
            .from("client_stripe_customers")
            .select("stripe_customer_id")
            .eq("profile_id", profileId)
            .eq("stripe_mode", mode)
            .single();
          if (winnerErr || !winner) throw new Error("No se pudo guardar el cliente de pago.");
          return winner.stripe_customer_id;
        },
        deleteCustomer: (id) => provider.deleteCustomer(id),
      },
      job.homeowner_id,
    );

    // Save the card only the first time. A second saved copy of the same card adds nothing and clutters the list.
    const saveCard = customerId ? !(await provider.hasReusableCard(customerId)) : false;

    session = await provider.createCheckout({
      customerId,
      saveCard,
      jobId: job.id,
      purpose: isDiagnostic ? "diagnostic" : "job",
      productName: isDiagnostic ? "Diagnóstico Listavy (prueba)" : "Reparación Listavy (prueba)",
      amountMinor,
      currency: provider.currency,
      fx,
      amountDop: split.amountDop,
      commissionDop: split.commissionDop,
      proPayoutDop: split.proPayoutDop,
      tipDop: split.tipDop,
      successUrl: appUrl + "/trabajos/" + job.id + "?pago=ok",
      cancelUrl: appUrl + "/trabajos/" + job.id + "?pago=cancelado",
      // A promo reservation is stale after 2 hours with no payment. The session ends first (110 minutes).
      expiresAtUnix: promoReserved ? Math.floor(Date.now() / 1000) + 110 * 60 : undefined,
    });
  } catch (e) {
    await admin.rpc("release_referral_reservation", { p_job: job.id });
    if (promoReserved) await admin.rpc("release_promo_reservation", { p_job: job.id });
    return json({ error: "No se pudo iniciar el pago.", detail: e instanceof Error ? e.message : null }, 502);
  }

  return json({
    url: session.url,
    charged_dop: split.chargedDop,
    tip_dop: split.tipDop,
    urgent_fee_dop: split.urgentFeeDop,
    amount_dop: split.amountDop,
    commission_dop: split.commissionDop,
    referral_discount_dop: split.referralDiscountDop,
    promo_discount_dop: split.promoDiscountDop,
  });
});
