"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { esRecipient as t } from "@/lib/i18n/recipient";

type Status = "missing_information" | "pending" | "ready" | "rejected";
type Destination = { bankName: string | null; last4: string | null; currency: string | null };
export type RecipientView = { started: boolean; status: Status | null; destination: Destination | null };

/**
 * Starts or resumes the Stripe-hosted form. The browser goes to Stripe in the same tab (no popup),
 * so it works inside a mobile app shell too. The link is minted at click time and never stored.
 */
export function RecipientSetup({
  email,
  initial,
  mode,
}: {
  email: string | null;
  initial: RecipientView;
  mode: "resume" | "return" | null;
}) {
  const router = useRouter();
  const [view, setView] = useState<RecipientView>(initial);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ran = useRef(false);

  async function invoke(body: Record<string, unknown>) {
    return createSupabaseBrowserClient().functions.invoke("payout-recipient", { body });
  }

  async function sync() {
    setError(null);
    setBusy(true);
    const { data, error: fnError } = await invoke({ action: "sync" });
    setBusy(false);
    if (fnError || !data?.status) {
      setError(t.errors.sync);
      return false;
    }
    setView({ started: true, status: data.status as Status, destination: data.destination as Destination });
    return true;
  }

  async function start(): Promise<void> {
    setError(null);
    setBusy(true);
    const { data, error: fnError } = await invoke({ action: "start", confirmedEmail: true });
    if (fnError || !data?.url) {
      setBusy(false);
      setError(t.errors.generic);
      return;
    }
    // Same-tab redirect to Stripe's hosted form. Stripe returns the pro to this page.
    window.location.href = data.url as string;
  }

  // Return from Stripe: sync once, then drop the query string so a refresh does not repeat it.
  // Refresh from Stripe (link used or expired): mint a new link and redirect again.
  useEffect(() => {
    if (ran.current || !mode) return;
    ran.current = true;
    if (mode === "return") {
      void sync().then((ok) => {
        if (ok) setNotice(t.returned);
        router.replace("/pro/pagos/cobros");
      });
    } else if (mode === "resume") {
      router.replace("/pro/pagos/cobros");
      void start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const statusText = view.status ? t.status[view.status] : null;

  return (
    <div className="stack">
      <p className="muted">{t.intro}</p>
      {notice ? <p role="status">{notice}</p> : null}

      {!view.started ? (
        <div className="stack">
          <p>{t.notStarted}</p>
          <p>
            {t.emailLabel}: <strong>{email ?? "—"}</strong>
          </p>
          <label className="row">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>{t.confirmEmail}</span>
          </label>
          <button className="button" type="button" disabled={busy || !confirmed || !email} onClick={start}>
            {busy ? t.opening : t.start}
          </button>
        </div>
      ) : (
        <div className="stack">
          <p>
            {t.statusLabel}: <strong>{statusText}</strong>
          </p>
          {view.destination?.bankName ? (
            <p className="muted">
              {t.destination}: {view.destination.bankName} •••• {view.destination.last4 ?? "—"} ({view.destination.currency ?? "—"})
            </p>
          ) : null}
          {view.status !== "ready" ? (
            <button className="button" type="button" disabled={busy || !email} onClick={start}>
              {busy ? t.opening : t.start}
            </button>
          ) : null}
          <button className="button secondary" type="button" disabled={busy} onClick={() => void sync()}>
            {busy ? t.syncing : t.sync}
          </button>
        </div>
      )}

      {error ? <p role="alert" className="error">{error}</p> : null}
    </div>
  );
}
