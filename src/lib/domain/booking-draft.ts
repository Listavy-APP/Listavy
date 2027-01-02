/**
 * Booking drafts for the MCP start_booking tool. Pure logic: no I/O, no app imports.
 * A draft is prepared, never booked. The customer approves it inside Listavy, which books through the normal
 * fixed-price path (create_fixed_booking, 0116) and takes payment there.
 */
import { formatDop } from "./mcp-listavy.ts";
import { ORIGIN } from "./agent-discovery.ts";

export const BOOKING_WINDOWS = ["morning", "afternoon", "evening"] as const;
export type BookingWindow = (typeof BOOKING_WINDOWS)[number];

const WINDOW_LABEL: Record<BookingWindow, { es: string; en: string }> = {
  morning: { es: "mañana", en: "morning" },
  afternoon: { es: "tarde", en: "afternoon" },
  evening: { es: "noche", en: "evening" },
};

/** Strict YYYY-MM-DD that is a real calendar day. Returns the date or null. */
export function parseBookingDate(input: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return input;
}

export function isBookingWindow(input: string): input is BookingWindow {
  return (BOOKING_WINDOWS as readonly string[]).includes(input);
}

/** The screen where the customer reviews the disclosure and approves. Route is built in a later PR. */
export function draftApprovalUrl(draftId: string): string {
  return `${ORIGIN}/reserva/borrador/${draftId}`;
}

/** Fields the disclosure shows. Copied from the draft snapshot, never recomputed. */
export type DraftSnapshot = {
  id: string;
  status: string;
  service_name: string;
  pro_name: string;
  zone: string;
  scheduled_date: string;
  scheduled_window: BookingWindow;
  total_dop: number;
  confirmed: boolean;
};

/** Bilingual plain summary of what was prepared. States that nothing is booked or paid yet. */
export function draftSummaryText(d: DraftSnapshot): string {
  const w = WINDOW_LABEL[d.scheduled_window];
  const total = formatDop(d.total_dop);
  const es = [
    `Reserva preparada, no confirmada: ${d.service_name}.`,
    `Profesional: ${d.pro_name} (${d.zone}).`,
    `Fecha y horario: ${d.scheduled_date}, ${w.es}.`,
    `Total: ${total}.`,
    "Aún no está reservada ni cobrada. Revísala y aprueba en Listavy, donde puedes cambiar de profesional antes de pagar.",
  ].join("\n");
  const en = [
    `Booking prepared, not confirmed: ${d.service_name}.`,
    `Pro: ${d.pro_name} (${d.zone}).`,
    `Date and time: ${d.scheduled_date}, ${w.en}.`,
    `Total: ${total}.`,
    "Not booked or paid yet. Review and approve in Listavy, where you can change the pro before paying.",
  ].join("\n");
  return `${es}\n\n${en}`;
}
