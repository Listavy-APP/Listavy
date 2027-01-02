"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { approveBookingDraft, cancelBookingDraft, confirmDraftPro, swapDraftPro } from "@/lib/data/bookingDrafts";
import { canApprove, type DraftViewState } from "@/lib/domain/booking-draft-view";
import { es } from "@/lib/i18n/es";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type Candidate = { id: string; name: string; zone: string };

/**
 * Actions on a booking draft. Each one calls a database function that enforces the rule. The screen only asks.
 * After a change the server snapshot is re-read, so the screen shows what is stored, never a local guess.
 */
export function DraftActions(props: {
  draftId: string;
  state: DraftViewState;
  confirmed: boolean;
  proId: string;
  jobId: string | null;
  candidates: Candidate[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSwap, setShowSwap] = useState(false);
  const [askCancel, setAskCancel] = useState(false);
  const supabase = createSupabaseBrowserClient();

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : es.bookingDraft.failed);
    } finally {
      setBusy(false);
    }
  }

  if (props.state === "converted" && props.jobId) {
    return (
      <div className="stack">
        <Link className="button" href={`/trabajos/${props.jobId}`}>
          {es.bookingDraft.viewJob}
        </Link>
      </div>
    );
  }
  if (props.state !== "prepared") return null;

  const approvable = canApprove(props.state, props.confirmed);

  return (
    <div className="stack">
      {props.confirmed ? (
        <p role="status">
          <b>{es.bookingDraft.confirmedYes}</b>
        </p>
      ) : (
        <p role="status" className="muted">
          {es.bookingDraft.confirmedNo}
        </p>
      )}

      {!props.confirmed ? (
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={() => run(() => confirmDraftPro(supabase, props.draftId, props.proId))}
        >
          {busy ? es.bookingDraft.working : es.bookingDraft.confirm}
        </button>
      ) : null}

      <button className="button secondary" type="button" disabled={busy} onClick={() => setShowSwap((v) => !v)} aria-expanded={showSwap}>
        {es.bookingDraft.change}
      </button>
      {showSwap ? (
        <section className="panel stack" aria-label={es.bookingDraft.changeTitle}>
          <b>{es.bookingDraft.changeTitle}</b>
          {props.candidates.length === 0 ? <p className="muted">{es.bookingDraft.changeNone}</p> : null}
          {props.candidates.map((c) => (
            <div key={c.id} className="panel" style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", minHeight: 44 }}>
              <span>
                <b>{c.name}</b> · {c.zone}
              </span>
              <button
                className="button secondary"
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await swapDraftPro(supabase, props.draftId, c.id);
                    setShowSwap(false);
                  })
                }
              >
                {es.bookingDraft.changeSelect}
              </button>
            </div>
          ))}
        </section>
      ) : null}

      {!approvable ? <p className="muted">{es.bookingDraft.confirmedNo}</p> : null}
      <button
        className="button"
        type="button"
        disabled={busy || !approvable}
        onClick={() =>
          run(async () => {
            const jobId = await approveBookingDraft(supabase, props.draftId);
            // Same step as a normal fixed-price booking: the job page holds the payment.
            router.push(`/trabajos/${jobId}`);
          })
        }
      >
        {es.bookingDraft.approve}
      </button>

      {askCancel ? (
        <div className="panel stack">
          <p>{es.bookingDraft.cancelAsk}</p>
          <button className="button" type="button" disabled={busy} onClick={() => run(() => cancelBookingDraft(supabase, props.draftId))}>
            {es.bookingDraft.cancelYes}
          </button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => setAskCancel(false)}>
            {es.bookingDraft.cancelKeep}
          </button>
        </div>
      ) : (
        <button className="button secondary" type="button" disabled={busy} onClick={() => setAskCancel(true)}>
          {es.bookingDraft.cancel}
        </button>
      )}

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
