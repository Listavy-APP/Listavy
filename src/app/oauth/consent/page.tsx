import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AUTHORIZATION_ID, consentPath } from "@/lib/mcp/links";
import { decideConsent } from "./actions";


// Reads ?authorization_id=, so the page renders per request (same pattern as the login page).
export const instant = false;

export const metadata: Metadata = { title: "Conectar Listavy · Listavy", robots: { index: false, follow: false } };

/**
 * OAuth consent for an AI assistant connecting to Listavy (Supabase Auth → OAuth Server → Authorization Path = /oauth/consent).
 * Read-only access. Works for every sign-in method, because it only needs the user's Listavy session.
 */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string; error?: string }> }) {
  await connection();
  const { authorization_id: id, error: errParam } = await searchParams;
  if (!id || !AUTHORIZATION_ID.test(id)) {
    return <Notice title="Conectar Listavy" message="Este enlace no es válido. This link is not valid." />;
  }
  if (errParam) return <Notice title="Conectar Listavy" message="No se pudo completar. Intenta de nuevo. Could not complete. Try again." />;

  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect(`/login?next=${encodeURIComponent(consentPath(id))}`);

  const { data: details, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !details) return <Notice title="Conectar Listavy" message="Este enlace ya no es válido. This link has expired." />;
  // Already approved for these scopes: Supabase hands back the client's redirect straight away.
  if (!("authorization_id" in details) && "redirect_url" in details && details.redirect_url) redirect(details.redirect_url);
  if (!("authorization_id" in details)) redirect("/oauth/consent?error=failed");

  const clientName = details.client?.name?.trim() || "Tu asistente";
  let host = "";
  try { host = new URL(details.redirect_uri).host; } catch { host = details.redirect_uri; }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <h1 className="text-2xl font-bold">Conectar Listavy</h1>
      <p className="mt-3 text-[17px]">{clientName} quiere ver servicios, precios, perfiles y el estado de tus reservas en Listavy.</p>
      <p className="mt-1 text-sm text-gray-600">Volverá a {host}. No puede pagar ni enviar mensajes. Puede preparar una reserva, que tú revisas y apruebas en Listavy.</p>
      <p className="mt-2 text-sm text-gray-600">{clientName} wants to view services, prices, pro profiles and your booking status. It cannot pay or send messages. It can prepare a booking that you review and approve in Listavy.</p>

      <form action={decideConsent} className="mt-6 flex flex-col gap-3">
        <input type="hidden" name="authorization_id" value={details.authorization_id} />
        <button type="submit" name="decision" value="approve" className="min-h-12 rounded-xl bg-blue-700 px-4 font-semibold text-white">Permitir · Allow</button>
        <button type="submit" name="decision" value="deny" className="min-h-12 rounded-xl border border-gray-300 px-4 font-semibold">No, gracias · Deny</button>
      </form>
    </main>
  );
}

function Notice({ title, message }: { title: string; message: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p role="alert" className="mt-3 text-[15px]">{message}</p>
      <Link href="/" className="mt-6 font-semibold underline">Volver a Listavy · Back to Listavy</Link>
    </main>
  );
}
