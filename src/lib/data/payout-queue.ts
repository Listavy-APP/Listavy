// Reads for Global Payouts sending. Uses the signed-in client, so RLS decides what each reader sees:
// a pro reads only their own rows, an admin reads all (migration 0126).
import type { SupabaseClient } from "@supabase/supabase-js";

export type ProBatchState = "queued" | "sending" | "paid" | "problem";

export type ProPayoutView = {
  queuedDop: number;
  queuedCount: number;
  batches: { id: string; state: ProBatchState; totalDop: number; createdAt: string }[];
};

const PRO_STATE: Record<string, ProBatchState> = {
  quoted: "sending",
  pending: "sending",
  paid: "paid",
  needs_funding: "problem",
  failed: "problem",
  returned: "problem",
};

export async function getProPayoutView(supabase: SupabaseClient): Promise<ProPayoutView> {
  const [queue, batches] = await Promise.all([
    supabase.from("payout_queue_items").select("amount_dop").is("batch_id", null).is("pulled_at", null),
    supabase.from("payout_batches").select("id, status, total_dop, created_at").order("created_at", { ascending: false }).limit(20),
  ]);
  const open = (queue.data ?? []) as { amount_dop: number }[];
  const rows = (batches.data ?? []) as { id: string; status: string; total_dop: number; created_at: string }[];
  return {
    queuedDop: open.reduce((sum, r) => sum + Number(r.amount_dop), 0),
    queuedCount: open.length,
    batches: rows
      .filter((r) => r.status !== "canceled")
      .map((r) => ({ id: r.id, state: PRO_STATE[r.status] ?? "problem", totalDop: Number(r.total_dop), createdAt: r.created_at })),
  };
}

export type AdminPayoutQueue = {
  /** Pro id to full name. Admins can read every profile (0001 profiles_select). */
  proNames: Record<string, string>;
  openByPro: { proId: string; count: number; totalDop: number }[];
  batches: { id: string; proId: string; status: string; totalDop: number; failureReason: string | null; createdAt: string }[];
  pulled: { paymentId: string | null; proId: string; amountDop: number; reason: string | null; pulledAt: string; batchId: string | null }[];
};

export async function getAdminPayoutQueue(supabase: SupabaseClient): Promise<AdminPayoutQueue> {
  const [open, batches, pulled] = await Promise.all([
    supabase.from("payout_queue_items").select("pro_id, amount_dop").is("batch_id", null).is("pulled_at", null),
    supabase.from("payout_batches").select("id, pro_id, status, total_dop, failure_reason, created_at")
      .order("created_at", { ascending: false }).limit(100),
    supabase.from("payout_queue_items").select("payment_id, pro_id, amount_dop, pulled_reason, pulled_at, batch_id")
      .not("pulled_at", "is", null).order("pulled_at", { ascending: false }).limit(50),
  ]);

  const byPro = new Map<string, { count: number; totalDop: number }>();
  for (const r of (open.data ?? []) as { pro_id: string; amount_dop: number }[]) {
    const cur = byPro.get(r.pro_id) ?? { count: 0, totalDop: 0 };
    cur.count += 1;
    cur.totalDop += Number(r.amount_dop);
    byPro.set(r.pro_id, cur);
  }

  const batchRows = (batches.data ?? []) as { id: string; pro_id: string; status: string; total_dop: number; failure_reason: string | null; created_at: string }[];
  const pulledRows = (pulled.data ?? []) as { payment_id: string | null; pro_id: string; amount_dop: number; pulled_reason: string | null; pulled_at: string; batch_id: string | null }[];
  const proIds = [...new Set([...byPro.keys(), ...batchRows.map((b) => b.pro_id), ...pulledRows.map((p) => p.pro_id)])];
  const names = proIds.length === 0 ? { data: [] } : await supabase.from("profiles").select("id, full_name").in("id", proIds);
  const proNames: Record<string, string> = {};
  for (const r of (names.data ?? []) as { id: string; full_name: string | null }[]) {
    if (r.full_name) proNames[r.id] = r.full_name;
  }

  return {
    proNames,
    openByPro: [...byPro.entries()].map(([proId, v]) => ({ proId, ...v })),
    batches: batchRows
      .map((r) => ({ id: r.id, proId: r.pro_id, status: r.status, totalDop: Number(r.total_dop), failureReason: r.failure_reason, createdAt: r.created_at })),
    pulled: pulledRows
      .map((r) => ({ paymentId: r.payment_id, proId: r.pro_id, amountDop: Number(r.amount_dop), reason: r.pulled_reason, pulledAt: r.pulled_at, batchId: r.batch_id })),
  };
}

export type AdminPayoutAttention = {
  kind: "unresolved_problem" | "stale_pending";
  batchId: string;
  proId: string;
  proName: string | null;
  totalDop: number;
  status: string;
  since: string;
};

/** Batches that need an admin (policy 3 and 4). Admin only: the RPC checks is_admin(). */
export async function getAdminAttention(supabase: SupabaseClient): Promise<AdminPayoutAttention[]> {
  const { data, error } = await supabase.rpc("admin_payout_attention");
  if (error || !data) return [];
  return (data as { kind: AdminPayoutAttention["kind"]; batch_id: string; pro_id: string; pro_name: string | null;
    total_dop: number; status: string; since: string }[]).map((r) => ({
    kind: r.kind,
    batchId: r.batch_id,
    proId: r.pro_id,
    proName: r.pro_name,
    totalDop: Number(r.total_dop),
    status: r.status,
    since: r.since,
  }));
}
