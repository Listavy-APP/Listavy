/**
 * Pure display rules for the admin reads: service requests and a job's deal trail.
 * No I/O, no app imports, so tests run under Node.
 */

export const TRAIL_KINDS = [
  "catalog_price",
  "quote_offered",
  "quote_revised",
  "quote_amended",
  "quote_declined",
  "quote_withdrawn",
  "quote_expired",
  "agreed",
  "lost",
] as const;
export type TrailKind = (typeof TRAIL_KINDS)[number];

export type TrailEvent = {
  id: string;
  kind: TrailKind;
  amount_dop: number | null;
  amount_before_dop: number | null;
  pro_id: string | null;
  occurred_at: string;
};

/** Plain Spanish label per kind. Kept exactly as agreed for the admin view. */
export const TRAIL_LABEL: Record<TrailKind, string> = {
  catalog_price: "Precio de catálogo",
  quote_offered: "Oferta",
  quote_revised: "Revisión de oferta",
  quote_amended: "Oferta ajustada",
  quote_declined: "Rechazada",
  quote_withdrawn: "Retirada",
  quote_expired: "Expirada",
  agreed: "Acuerdo",
  lost: "Perdido",
};

/** RD$ with thousands separators. Same shape as the public money format. */
export function formatDopEs(amount: number): string {
  return `RD$${Math.round(amount).toLocaleString("es-DO")}`;
}

/** Amount text. An amendment shows the before amount, so the change is visible. Lost has no amount. */
export function trailAmountText(e: Pick<TrailEvent, "kind" | "amount_dop" | "amount_before_dop">): string {
  if (e.amount_dop === null) return "—";
  if (e.kind === "quote_amended" && e.amount_before_dop !== null) {
    return `${formatDopEs(e.amount_dop)} (antes ${formatDopEs(e.amount_before_dop)})`;
  }
  return formatDopEs(e.amount_dop);
}

/** Date order, oldest first. Ties keep a stable order by id. */
export function sortTrail<T extends { occurred_at: string; id: string }>(events: T[]): T[] {
  return [...events].sort((a, b) => {
    const t = Date.parse(a.occurred_at) - Date.parse(b.occurred_at);
    if (t !== 0) return t;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export type ServiceRequestLike = {
  trade: string;
  municipality_id: string;
  full_name: string;
  phone: string;
  note: string | null;
  created_at: string;
};

/** Municipality name for a request, or a dash when the id is not in the catalog. */
export function municipalityNameFor(id: string, names: Record<string, string>): string {
  return names[id] ?? "—";
}
