/**
 * Listavy MCP, stage 1 (read-only). Pure logic only: no I/O, no imports from the app.
 * Rules: the assistant only ever sees what the database returns. Nothing is invented here.
 */

/** Display labels for the seven trades. Pinned to the strings in trades.test.ts. */
export const TRADE_LABELS_ES: Record<string, string> = {
  plumber: "Plomería",
  electrician: "Electricidad",
  ac_technician: "Aire acondicionado",
  painter: "Pintura",
  locksmith: "Cerrajería",
  carpenter: "Carpintería",
  blacksmith: "Herrería",
};

export const TRADE_LABELS_EN: Record<string, string> = {
  plumber: "Plumbing",
  electrician: "Electrical",
  ac_technician: "Air conditioning",
  painter: "Painting",
  locksmith: "Locksmith",
  carpenter: "Carpentry",
  blacksmith: "Blacksmith",
};

/** Job statuses the database allows (jobs_status_check). Anything else is shown raw, never guessed. */
export const BOOKING_STATUS_ES: Record<string, string> = {
  requested: "Solicitado, esperando respuesta del profesional",
  quoted: "Cotizado",
  accepted: "Aceptado por el profesional",
  in_progress: "En curso",
  awaiting_approval: "Esperando tu aprobación",
  completed: "Completado",
  disputed: "En disputa",
  cancelled: "Cancelado",
};

export const BOOKING_STATUS_EN: Record<string, string> = {
  requested: "Requested, waiting for the pro to respond",
  quoted: "Quoted",
  accepted: "Accepted by the pro",
  in_progress: "In progress",
  awaiting_approval: "Waiting for your approval",
  completed: "Completed",
  disputed: "In dispute",
  cancelled: "Cancelled",
};

export type ServiceRow = {
  id: string;
  trade: string;
  slug: string;
  name_es: string;
  includes_es: string;
  price_dop: number;
  active: boolean;
  sort_order: number;
};

export type ServiceOut = {
  id: string;
  trade: string;
  trade_label: string;
  name: string;
  price_dop: number;
  price_text: string;
  includes: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** "RD$1,500" with comma grouping. Prices come straight from the catalog. */
export function formatDop(amount: number): string {
  return `RD$${Math.round(amount).toLocaleString("en-US")}`;
}

/** Only active services, filtered by trade key when given, in catalog order. */
export function selectActiveServices(rows: readonly ServiceRow[], trade?: string | null): ServiceRow[] {
  return rows
    .filter((r) => r.active && (!trade || r.trade === trade))
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.name_es.localeCompare(b.name_es, "es"));
}

export function toServiceOut(row: ServiceRow): ServiceOut {
  return {
    id: row.id,
    trade: row.trade,
    trade_label: TRADE_LABELS_ES[row.trade] ?? row.trade,
    name: row.name_es,
    price_dop: row.price_dop,
    price_text: formatDop(row.price_dop),
    includes: row.includes_es,
  };
}

/** Plain-text answer for the assistant. Bilingual, Spanish first. */
export function serviceListText(services: ServiceOut[], lang: "es" | "en" = "es"): string {
  if (services.length === 0) {
    return lang === "es"
      ? "No hay servicios a precio fijo activos para esa búsqueda. No inventes ninguno."
      : "There are no active fixed-price services for that search. Do not invent any.";
  }
  const header = lang === "es" ? "Servicios a precio fijo (precio exacto de Listavy):" : "Fixed-price services (exact Listavy price):";
  const lines = services.map((s) => `- ${s.name} · ${s.trade_label} · ${s.price_text}`);
  return [header, ...lines].join("\n");
}

export function serviceDetailText(s: ServiceOut): string {
  return [
    `${s.name} · ${s.trade_label}`,
    `Precio: ${s.price_text} (precio fijo)`,
    "Qué incluye:",
    s.includes,
    "Price: " + s.price_text + " (fixed price). What is included: " + s.includes,
  ].join("\n");
}

/** Status text for the assistant. Unknown statuses are passed through as the raw value. */
export function bookingStatusText(status: string): { es: string; en: string } {
  return {
    es: BOOKING_STATUS_ES[status] ?? `Estado: ${status}`,
    en: BOOKING_STATUS_EN[status] ?? `Status: ${status}`,
  };
}

/** Keeps only the public card fields the assistant may show. No phone, no ids of other users, no internal stages. */
export function proOut(card: {
  id: string;
  full_name: string | null;
  trade: string;
  zone: string;
  price_min_dop: number;
  price_max_dop: number;
  price_unit: string;
  available: boolean;
  is_demo: boolean;
}, verified: boolean) {
  return {
    id: card.id,
    name: card.full_name ?? "",
    trade: card.trade,
    trade_label: TRADE_LABELS_ES[card.trade] ?? card.trade,
    zone: card.zone,
    price_range_text: `${formatDop(card.price_min_dop)} – ${formatDop(card.price_max_dop)}`,
    price_unit: card.price_unit,
    accepting_requests: card.available,
    verified,
  };
}
