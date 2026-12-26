"use server";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AUTHORIZATION_ID, consentPath } from "@/lib/mcp/links";

/** Approve or deny an MCP client, as the signed-in user. Supabase returns where to send the browser. */
export async function decideConsent(formData: FormData): Promise<void> {
  const id = String(formData.get("authorization_id") ?? "");
  const approve = formData.get("decision") === "approve";
  if (!AUTHORIZATION_ID.test(id)) redirect("/oauth/consent?error=invalid");
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect(`/login?next=${encodeURIComponent(consentPath(id))}`);
  const { data, error } = approve
    ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data?.redirect_url) {
    console.error("[oauth] consent decision failed", error?.message);
    redirect("/oauth/consent?error=failed");
  }
  redirect(data.redirect_url);
}
