import type { SupabaseClient } from "@supabase/supabase-js";

/** Client calls for the booking draft screen. Each one is a database function; the database enforces the rules. */

export async function confirmDraftPro(supabase: SupabaseClient, draftId: string, proId: string): Promise<void> {
  const { error } = await supabase.rpc("confirm_booking_draft_pro", { p_draft: draftId, p_pro_id: proId });
  if (error) throw new Error(error.message);
}

export async function swapDraftPro(supabase: SupabaseClient, draftId: string, newProId: string): Promise<void> {
  const { error } = await supabase.rpc("swap_booking_draft_pro", { p_draft: draftId, p_new_pro_id: newProId });
  if (error) throw new Error(error.message);
}

/** Books through create_fixed_booking and returns the job id. The payment step is the job page, as for any fixed-price booking. */
export async function approveBookingDraft(supabase: SupabaseClient, draftId: string): Promise<string> {
  const { data, error } = await supabase.rpc("approve_booking_draft", { p_draft: draftId });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function cancelBookingDraft(supabase: SupabaseClient, draftId: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_booking_draft", { p_draft: draftId });
  if (error) throw new Error(error.message);
}
