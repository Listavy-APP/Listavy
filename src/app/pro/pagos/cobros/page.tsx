import { redirect } from "next/navigation";
import { connection } from "next/server";
import { BackBar } from "@/components/BackBar";
import { getCurrentProfile } from "@/lib/data/profiles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { esRecipient } from "@/lib/i18n/recipient";
import { RecipientSetup, type RecipientView } from "./RecipientSetup";

export const metadata = { title: esRecipient.title };

// Session-dependent page: block on the server so the auth redirect returns a real 307.
export const instant = false;

type Search = { estado?: string; reanudar?: string };

/**
 * Global Payouts recipient setup. Flag OFF: redirect to /pro/pagos, nothing shown.
 * Returning from Stripe (estado=retorno) and refresh (reanudar=1) are handled by the client component.
 */
export default async function ProCobrosPage({ searchParams }: { searchParams: Promise<Search> }) {
  await connection();
  const sp = await searchParams;
  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login?next=/pro/pagos/cobros");

  const profile = await getCurrentProfile(supabase);
  if (!profile || profile.role !== "pro") redirect("/cuenta");

  const { data: flagOn } = await supabase.rpc("global_payouts_enabled");
  if (flagOn !== true) redirect("/pro/pagos");

  const { data: row } = await supabase
    .from("pro_payout_recipients")
    .select("status, destination_bank_name, destination_last4, destination_currency")
    .eq("pro_id", profile.id)
    .maybeSingle();

  const initial: RecipientView = row
    ? {
        started: true,
        status: row.status as RecipientView["status"],
        destination: {
          bankName: (row.destination_bank_name as string | null) ?? null,
          last4: (row.destination_last4 as string | null) ?? null,
          currency: (row.destination_currency as string | null) ?? null,
        },
      }
    : { started: false, status: null, destination: null };

  const mode = sp.reanudar === "1" ? "resume" : sp.estado === "retorno" ? "return" : null;

  return (
    <section className="stack">
      <BackBar href="/pro/pagos" />
      <h1 className="page-title">{esRecipient.title}</h1>
      <RecipientSetup email={profile.email ?? null} initial={initial} mode={mode} />
    </section>
  );
}
