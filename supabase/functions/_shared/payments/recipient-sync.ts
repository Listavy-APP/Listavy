// Reads a recipient from Stripe and writes its status and display summary. Shared by the pro sync call and the webhook.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { retrieveRecipient, listPayoutMethods, type StripeRecipientConfig } from "./recipient.ts";
import { destinationOf, recipientStatus, type RecipientAccountLike } from "./recipient-status.ts";

export async function syncRecipient(admin: SupabaseClient, cfg: StripeRecipientConfig, accountId: string) {
  const account = (await retrieveRecipient(cfg, accountId)) as RecipientAccountLike;
  const methods = await listPayoutMethods(cfg, accountId);
  const status = recipientStatus(account, methods.length > 0);
  const dest = destinationOf(methods[0]);
  const { data, error } = await admin
    .from("pro_payout_recipients")
    .update({
      status,
      destination_bank_name: dest.bankName,
      destination_last4: dest.last4,
      destination_currency: dest.currency,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("recipient_account_id", accountId)
    .select("pro_id, status, destination_bank_name, destination_last4, destination_currency")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Same gate as the pro flow. Reads the raw row with the service role. */
export async function globalPayoutsOn(admin: SupabaseClient): Promise<boolean> {
  const { data } = await admin.from("platform_settings").select("value").eq("key", "global_payouts_enabled").maybeSingle();
  return (data?.value as { enabled?: boolean } | undefined)?.enabled === true;
}
