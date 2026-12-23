"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { esPayouts } from "@/lib/i18n/payout-sending";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/** Clears the hold on a failed/returned batch's items (admin_release_payout_items, admin only, aal2). Manual re-send. */
export function ReleasePayoutButton({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function release() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const supabase = createSupabaseBrowserClient();
    const { error } = await supabase.rpc("admin_release_payout_items", { p_batch: batchId });
    setBusy(false);
    if (error) {
      setMessage(esPayouts.attentionReleaseFailed);
      return;
    }
    setMessage(esPayouts.attentionReleased);
    router.refresh();
  }

  return (
    <>
      <button className="button secondary" type="button" onClick={release} disabled={busy}>
        {esPayouts.attentionRelease}
      </button>
      {message ? <p role="status">{message}</p> : null}
    </>
  );
}
