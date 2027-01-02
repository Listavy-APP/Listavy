/**
 * Display rules for the booking draft screen (/reserva/borrador/[id]). Pure logic: no I/O, no app imports.
 * The screen shows the stored snapshot exactly as saved. Only the state is derived here.
 */

export type DraftRow = {
  status: "prepared" | "converted" | "cancelled";
  expires_at: string;
  confirmed_at: string | null;
  job_id: string | null;
};

export type DraftViewState = "prepared" | "expired" | "converted" | "cancelled";

/** Derives what the screen shows. A prepared draft past its expiry is "expired", and nothing can be approved on it. */
export function deriveDraftState(draft: DraftRow, nowMs: number): DraftViewState {
  if (draft.status === "converted") return "converted";
  if (draft.status === "cancelled") return "cancelled";
  return Date.parse(draft.expires_at) <= nowMs ? "expired" : "prepared";
}

/** Approve needs a prepared draft whose pro the human confirmed. Mirrors approve_booking_draft. */
export function canApprove(state: DraftViewState, confirmed: boolean): boolean {
  return state === "prepared" && confirmed;
}

/** Other pros for the swap list: opted into the service (from the caller), not the current pro, no duplicates. */
export function swapCandidates<T extends { id: string }>(pros: T[], currentProId: string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of pros) {
    if (p.id === currentProId || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}
