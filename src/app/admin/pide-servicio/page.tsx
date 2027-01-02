import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { RecordList, type RecordItem } from "../RecordList";
import { listMunicipalities } from "@/lib/data/municipalities";
import { getCurrentProfile } from "@/lib/data/profiles";
import { getTradeMap } from "@/lib/data/trades-server";
import { labelOf } from "@/lib/data/trades";
import { municipalityNameFor, type ServiceRequestLike } from "@/lib/domain/admin-reads";
import { es } from "@/lib/i18n/es";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: es.adminReads.requestsTitle };
// Session-dependent page: read at request time, never cached.
export const instant = false;

const LIMIT = 200;

function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-DO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Santo_Domingo" });
}

type Row = ServiceRequestLike & { id: string; requester_id: string };

export default async function AdminServiceRequestsPage() {
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login?next=/admin/pide-servicio");
  const profile = await getCurrentProfile(supabase);
  if (!profile || profile.role !== "admin") notFound();

  // Newest first. RLS limits this read to admins (service_requests_admin_read).
  const { data, error } = await supabase
    .from("service_requests")
    .select("id,requester_id,trade,municipality_id,full_name,phone,note,created_at")
    .order("created_at", { ascending: false })
    .limit(LIMIT);
  if (error) throw new Error(`service_requests: ${error.message}`);
  const rows = (data ?? []) as Row[];

  const requesterIds = [...new Set(rows.map((r) => r.requester_id))];
  const { data: accounts } = requesterIds.length
    ? await supabase.from("profiles").select("id,full_name").in("id", requesterIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const accountName = Object.fromEntries((accounts ?? []).map((a) => [a.id, a.full_name ?? "—"]));

  const [municipalities, tradeMap] = await Promise.all([listMunicipalities(supabase), getTradeMap()]);
  const municipalityName = Object.fromEntries(municipalities.map((m) => [m.id, m.name]));

  const items: RecordItem[] = rows.map((r) => ({
    key: r.id,
    title: `${labelOf(tradeMap, r.trade)} · ${municipalityNameFor(r.municipality_id, municipalityName)}`,
    rows: [
      [es.adminReads.cols.date, dateTime(r.created_at)],
      [es.adminReads.cols.requester, accountName[r.requester_id] ?? "—"],
      [es.adminReads.cols.contact, r.full_name],
      [es.adminReads.cols.phone, r.phone],
      [es.adminReads.cols.trade, labelOf(tradeMap, r.trade)],
      [es.adminReads.cols.municipality, municipalityNameFor(r.municipality_id, municipalityName)],
      [es.adminReads.cols.note, r.note ?? "—"],
    ],
  }));

  return (
    <section className="stack">
      <h1>{es.adminReads.requestsTitle}</h1>
      <p className="muted">{es.adminReads.requestsSubtitle}</p>
      <p className="muted">{es.adminReads.requestsNoState}</p>
      {rows.length === 0 ? <p className="muted">{es.adminReads.requestsEmpty}</p> : <RecordList items={items} />}
      {rows.length === LIMIT ? <p className="muted">{es.adminReads.requestsCapped}</p> : null}
    </section>
  );
}
