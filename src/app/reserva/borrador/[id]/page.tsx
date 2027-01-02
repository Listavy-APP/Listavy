import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { DraftActions } from "./DraftActions";
import { getProCardsByIds } from "@/lib/data/pros";
import { listFixedServicePros } from "@/lib/data/fixed";
import { deriveDraftState, swapCandidates, type DraftViewState } from "@/lib/domain/booking-draft-view";
import type { ScheduleWindow } from "@/lib/domain/schedule";
import { es } from "@/lib/i18n/es";
import { isUuid } from "@/lib/domain/uuid";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: es.bookingDraft.title };
export const instant = false;

const MAX_SWAP_OPTIONS = 12;

type Draft = {
  id: string;
  status: "prepared" | "converted" | "cancelled";
  expires_at: string;
  confirmed_at: string | null;
  job_id: string | null;
  fixed_service_id: string;
  pro_id: string;
  municipality_id: string;
  snap_service_name_es: string;
  snap_service_includes: string;
  snap_pro_name: string;
  snap_pro_zone: string;
  scheduled_date: string;
  scheduled_window: ScheduleWindow;
  snap_price_dop: number;
};

const DRAFT_COLUMNS =
  "id,status,expires_at,confirmed_at,job_id,fixed_service_id,pro_id,municipality_id,snap_service_name_es,snap_service_includes,snap_pro_name,snap_pro_zone,scheduled_date,scheduled_window,snap_price_dop";

/** Owner-only. RLS returns no row to anyone else, so another account gets the same 404 as a missing draft. */
export default async function BookingDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  // Per-request render: the session and the clock are read at request time.
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(`/reserva/borrador/${id}`)}`);

  const { data } = await supabase.from("booking_drafts").select(DRAFT_COLUMNS).eq("id", id).maybeSingle();
  if (!data) notFound();
  const d = data as unknown as Draft;

  // eslint-disable-next-line react-hooks/purity -- Server page: request time read once per request, after connection(). The expiry check must use it.
  const state: DraftViewState = deriveDraftState(d, Date.now());
  const confirmed = d.confirmed_at !== null;

  // Swap options only while the draft can still change. Same municipality, same service, opted-in pros only.
  let candidates: { id: string; name: string; zone: string }[] = [];
  if (state === "prepared") {
    const rows = await listFixedServicePros(supabase, d.fixed_service_id, d.municipality_id);
    const others = swapCandidates(rows.map((r) => ({ id: r.pro_id })), d.pro_id).slice(0, MAX_SWAP_OPTIONS);
    const cards = await getProCardsByIds(supabase, others.map((o) => o.id));
    candidates = cards
      .filter((c) => !c.is_demo)
      .map((c) => ({ id: c.id, name: c.full_name ?? "Profesional", zone: c.zone }));
  }

  const when = new Date(`${d.scheduled_date}T12:00:00`).toLocaleDateString("es-DO", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Santo_Domingo",
  });
  const windowLabel = es.schedule.windows[d.scheduled_window];

  return (
    <main className="stack" style={{ padding: "16px 0" }}>
      <h1>{es.bookingDraft.title}</h1>

      <section className="panel stack" aria-live="polite">
        <b>{es.bookingDraft.stateTitle[state]}</b>
        <p className="muted">{es.bookingDraft.stateBody[state]}</p>
        {state === "prepared" ? <p className="muted">{es.bookingDraft.notBooked}</p> : null}
      </section>

      <section className="panel stack" aria-label={es.bookingDraft.title}>
        <p>
          <span className="muted">{es.bookingDraft.service}</span>
          <br />
          <b>{d.snap_service_name_es}</b>
        </p>
        <p>
          <span className="muted">{es.bookingDraft.includes}</span>
          <br />
          {d.snap_service_includes}
        </p>
        <p>
          <span className="muted">{es.bookingDraft.pro}</span>
          <br />
          <b>{d.snap_pro_name}</b> · {d.snap_pro_zone}
        </p>
        <p>
          <span className="muted">{es.bookingDraft.when}</span>
          <br />
          {when}, {windowLabel}
        </p>
        <p>
          <span className="muted">{es.bookingDraft.total}</span>
          <br />
          <b>{es.money.dop(d.snap_price_dop)}</b>
        </p>
        {state === "prepared" ? <p className="muted">{es.bookingDraft.snapshotHint}</p> : null}
      </section>

      <DraftActions
        draftId={d.id}
        state={state}
        confirmed={confirmed}
        proId={d.pro_id}
        jobId={d.job_id}
        candidates={candidates}
      />

      <p>
        <Link href="/pedir">{es.bookingDraft.back}</Link>
      </p>
    </main>
  );
}
