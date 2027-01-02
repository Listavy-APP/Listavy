import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { RecordList, type RecordItem } from "../../RecordList";
import { getCurrentProfile } from "@/lib/data/profiles";
import { getTradeMap } from "@/lib/data/trades-server";
import { labelOf } from "@/lib/data/trades";
import { TRAIL_LABEL, sortTrail, trailAmountText, type TrailEvent } from "@/lib/domain/admin-reads";
import { es } from "@/lib/i18n/es";
import { isUuid } from "@/lib/domain/uuid";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: es.adminReads.trailTitle };
// Session-dependent page: read at request time, never cached.
export const instant = false;

function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-DO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Santo_Domingo" });
}

/** Admin view of one job's deal trail. Reached by job id. RLS lets admins read every event. */
export default async function AdminJobTrailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(`/admin/trabajos/${id}`)}`);
  const profile = await getCurrentProfile(supabase);
  if (!profile || profile.role !== "admin") notFound();

  const { data: job } = await supabase.from("jobs").select("id,trade,zone,status,created_at").eq("id", id).maybeSingle();
  if (!job) notFound();
  const j = job as { id: string; trade: string; zone: string; status: string; created_at: string };

  const { data: eventRows, error } = await supabase
    .from("job_deal_events")
    .select("id,kind,amount_dop,amount_before_dop,pro_id,occurred_at")
    .eq("job_id", id);
  if (error) throw new Error(`job_deal_events: ${error.message}`);
  const events = sortTrail((eventRows ?? []) as (TrailEvent & { occurred_at: string })[]);

  const proIds = [...new Set(events.map((e) => e.pro_id).filter((v): v is string => v !== null))];
  const { data: pros } = proIds.length
    ? await supabase.from("profiles").select("id,full_name").in("id", proIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const proName = Object.fromEntries((pros ?? []).map((p) => [p.id, p.full_name ?? "—"]));
  const tradeMap = await getTradeMap();

  const items: RecordItem[] = events.map((e) => ({
    key: e.id,
    title: TRAIL_LABEL[e.kind],
    rows: [
      [es.adminReads.trailWhen, dateTime(e.occurred_at)],
      [es.adminReads.trailAmount, trailAmountText(e)],
      [es.adminReads.trailPro, e.pro_id ? proName[e.pro_id] ?? "—" : es.adminReads.noPro],
    ],
  }));

  return (
    <section className="stack">
      <p>
        <Link href="/admin">{es.adminReads.trailBack}</Link>
      </p>
      <h1>{es.adminReads.trailTitle}</h1>
      <p className="muted">
        {es.adminReads.trailJob}: {labelOf(tradeMap, j.trade)} · {j.zone} · {j.status} · {dateTime(j.created_at)}
      </p>
      <p className="muted">{es.adminReads.trailSubtitle}</p>
      {events.length === 0 ? <p className="muted">{es.adminReads.trailEmpty}</p> : <RecordList items={items} />}
    </section>
  );
}
