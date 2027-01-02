import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { CITIES, type City } from "@/lib/domain/catalog";
import {
  bookingStatusText,
  isUuid,
  proOut,
  selectActiveServices,
  serviceDetailText,
  serviceListText,
  toServiceOut,
  type ServiceRow,
} from "@/lib/domain/mcp-listavy";
import { draftApprovalUrl, draftSummaryText, isBookingWindow, parseBookingDate, type DraftSnapshot } from "@/lib/domain/booking-draft";
import { listMunicipalities } from "@/lib/data/municipalities";
import { getProCard, listProCards } from "@/lib/data/pros";
import { listActiveFixedServices, listFixedServicePros } from "@/lib/data/fixed";
import { verifiedKindsByPro } from "@/lib/data/verifiedFlags";
import { defineTool, ToolError, type ToolDef, type ToolOutput } from "@/lib/mcp-kit";

/** Everything a stage 1 tool may use: the signed-in user's RLS-bound client. Nothing else. */
export type ListavyCtx = { db: SupabaseClient };

const TRADE = z.string().trim().min(1).max(40).describe("Clave del oficio, por ejemplo plumber, electrician, ac_technician. Example: plumber.");
const CITY = z.enum(CITIES).describe("Ciudad: santo_domingo, santiago, puerto_plata, la_romana. City key.");
const ID = z.string().describe("Identificador UUID. UUID id.");

/** Searches fixed-price services. City keeps services with a pro in that municipality. */
export const searchServices = defineTool<ListavyCtx, { category: z.ZodOptional<typeof TRADE>; city: z.ZodOptional<typeof CITY> }>({
  name: "search_services",
  public: true,
  title: "Buscar servicios a precio fijo / Search fixed-price services",
  description:
    "Busca servicios a precio fijo de Listavy por oficio y ciudad. Devuelve solo los servicios que Listavy publica con precio exacto; nunca inventa servicios ni precios. " +
    "Search Listavy fixed-price services by trade and city. Returns only services Listavy publishes with an exact price; never invents services or prices.",
  input: { category: TRADE.optional(), city: CITY.optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: async (ctx, args) => {
    const rows = (await listActiveFixedServices(ctx.db)) as unknown as ServiceRow[];
    let services = selectActiveServices(rows, args.category ?? null);
    if (args.city && services.length > 0) {
      const municipality = await municipalityForCity(ctx.db, args.city);
      if (!municipality) services = [];
      else {
        const kept: ServiceRow[] = [];
        for (const s of services) {
          const pros = await listFixedServicePros(ctx.db, s.id, municipality);
          if (pros.some((p) => p.municipality_id === municipality)) kept.push(s);
        }
        services = kept;
      }
    }
    const out = services.map(toServiceOut);
    return { text: serviceListText(out, "es") + "\n\n" + serviceListText(out, "en"), data: { services: out } };
  },
});

/** Full detail for one active service: exact price and the "Qué incluye" text. */
export const getService = defineTool<ListavyCtx, { service_id: z.ZodString }>({
  name: "get_service",
  public: true,
  title: "Ver servicio / Get service",
  description:
    "Devuelve un servicio a precio fijo activo: precio exacto y 'Qué incluye'. Requiere el id del servicio. " +
    "Return one active fixed-price service: exact price and what is included. Requires the service id.",
  input: { service_id: ID },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: async (ctx, args) => {
    if (!isUuid(args.service_id)) throw new ToolError("El id del servicio no es válido. Invalid service id.");
    const rows = (await listActiveFixedServices(ctx.db)) as unknown as ServiceRow[];
    const row = rows.find((r) => r.id === args.service_id && r.active);
    if (!row) throw new ToolError("Ese servicio no está disponible. This service is not available.");
    const out = toServiceOut(row);
    return { text: serviceDetailText(out), data: { service: out } };
  },
});

/** Public pro search: approved, not demo, in a city, optionally by trade. No phone numbers. */
export const searchPros = defineTool<ListavyCtx, { trade: z.ZodOptional<typeof TRADE>; city: z.ZodOptional<typeof CITY> }>({
  name: "search_pros",
  public: true,
  title: "Buscar profesionales / Search pros",
  description:
    "Busca profesionales aprobados en Listavy por oficio y ciudad. Muestra datos públicos y si tienen la insignia verificada. Sin teléfonos. " +
    "Search approved Listavy professionals by trade and city. Shows public profile data and verified-badge status. No phone numbers.",
  input: { trade: TRADE.optional(), city: CITY.optional() },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: async (ctx, args) => {
    const cards = await listProCards(ctx.db, { trade: (args.trade ?? null) as never, city: (args.city ?? undefined) as City | undefined });
    // Bounded: the first 20 matches. The assistant tells the user when there are more.
    const visible = cards.filter((c) => !c.is_demo).slice(0, 20);
    const verified = await verifiedKindsByPro(ctx.db, visible.map((c) => ({ id: c.id, isCompany: c.pro_type === "company" })));
    const pros = visible.map((c) => proOut(c, verified.has(c.id)));
    const lines = pros.map((p) => `- ${p.name} · ${p.trade_label} · ${p.zone} · ${p.price_range_text}${p.verified ? " · ✓ verificado" : ""}`);
    const text = pros.length === 0
      ? "No encontré profesionales para esa búsqueda. No inventes ninguno. No pros found for that search."
      : ["Profesionales aprobados:", ...lines, ...(cards.length > 20 ? ["Hay más resultados; pide una zona o un oficio más específico. More results exist; narrow by trade or city."] : [])].join("\n");
    return { text, data: { pros } };
  },
});

/** One pro's public profile. Demo or unapproved pros answer "not found". */
export const getProProfile = defineTool<ListavyCtx, { pro_id: z.ZodString }>({
  name: "get_pro_profile",
  public: true,
  title: "Ver perfil profesional / Get pro profile",
  description:
    "Devuelve el perfil público de un profesional aprobado: nombre, oficio, zona, rango de precio y estado de verificación. Sin teléfono. " +
    "Return one approved professional's public profile: name, trade, zone, price range and verification status. No phone.",
  input: { pro_id: ID },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: async (ctx, args) => {
    if (!isUuid(args.pro_id)) throw new ToolError("El id del profesional no es válido. Invalid pro id.");
    const card = await getProCard(ctx.db, args.pro_id);
    if (!card || card.is_demo) throw new ToolError("Ese profesional no está disponible. This professional is not available.");
    const verified = await verifiedKindsByPro(ctx.db, [{ id: card.id, isCompany: card.pro_type === "company" }]);
    const pro = proOut(card, verified.has(card.id));
    return { text: `${pro.name} · ${pro.trade_label} · ${pro.zone} · ${pro.price_range_text}${pro.verified ? " · ✓ verificado" : ""}`, data: { pro } };
  },
});

/** Booking state for one job the user is a party to. RLS hides every other job. */
export const getBookingStatus = defineTool<ListavyCtx, { job_id: z.ZodString }>({
  name: "get_booking_status",
  title: "Estado de la reserva / Booking status",
  description:
    "Devuelve el estado de una reserva tuya en Listavy. Solo ves reservas en las que participas. " +
    "Return the status of one of your Listavy bookings. You only see bookings you are part of.",
  input: { job_id: ID },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: async (ctx, args) => {
    if (!isUuid(args.job_id)) throw new ToolError("El id de la reserva no es válido. Invalid booking id.");
    const { data, error } = await ctx.db.from("jobs").select("id,status,trade,zone,created_at").eq("id", args.job_id).maybeSingle();
    if (error) throw new Error(`jobs: ${error.message}`);
    if (!data) throw new ToolError("No encontré esa reserva en tu cuenta. No booking found in your account.");
    const row = data as { id: string; status: string; trade: string; zone: string; created_at: string };
    const s = bookingStatusText(row.status);
    return {
      text: `Reserva ${row.id}: ${s.es}\nBooking ${row.id}: ${s.en}`,
      data: { booking: { id: row.id, status: row.status, trade: row.trade, zone: row.zone, created_at: row.created_at } },
    };
  },
});

/**
 * Prepares a fixed-price booking draft for the signed-in user. Write tool, OAuth only (no public flag, so the kit
 * answers 401 without a token). It never books and never takes payment: the draft is a snapshot the customer
 * approves inside Listavy, where the pro can still be changed before payment.
 */
export const startBooking = defineTool<ListavyCtx, { service_id: z.ZodString; pro_id: z.ZodString; city: typeof CITY; date: z.ZodString; window: z.ZodString }>({
  name: "start_booking",
  title: "Preparar reserva / Prepare booking",
  description:
    "Prepara una reserva de servicio a precio fijo para tu cuenta. No la confirma ni cobra: la revisas y apruebas en Listavy, donde puedes cambiar de profesional antes de pagar. " +
    "Prepare a fixed-price booking in your account. It does not confirm or charge: you review and approve it in Listavy, where you can change the pro before paying.",
  input: {
    service_id: ID.describe("Id del servicio a precio fijo. Fixed-price service id."),
    pro_id: ID.describe("Id del profesional que ofrece ese servicio. Pro id offering that service."),
    city: CITY,
    date: z.string().describe("Fecha YYYY-MM-DD, hasta 60 días. Date YYYY-MM-DD, up to 60 days ahead."),
    window: z.string().describe("Horario: morning, afternoon o evening. Time window: morning, afternoon or evening."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  run: async (ctx, args) => {
    if (!isUuid(args.service_id)) throw new ToolError("El id del servicio no es válido. Invalid service id.");
    if (!isUuid(args.pro_id)) throw new ToolError("El id del profesional no es válido. Invalid pro id.");
    const date = parseBookingDate(args.date);
    if (!date) throw new ToolError("La fecha debe ser YYYY-MM-DD. Date must be YYYY-MM-DD.");
    if (!isBookingWindow(args.window)) throw new ToolError("El horario debe ser morning, afternoon o evening. Window must be morning, afternoon or evening.");
    const municipality = await municipalityForCity(ctx.db, args.city);
    if (!municipality) throw new ToolError("No hay municipio para esa ciudad. No municipality for that city.");

    const { data: draftId, error } = await ctx.db.rpc("prepare_booking_draft", {
      p_service_id: args.service_id,
      p_pro_id: args.pro_id,
      p_municipality_id: municipality,
      p_date: date,
      p_window: args.window,
    });
    if (error) {
      // Intended gate messages are raised with P0001 or 22023. Anything else is an unexpected failure.
      if (error.code === "P0001" || error.code === "22023") throw new ToolError(error.message);
      throw new Error(`prepare_booking_draft: ${error.message}`);
    }

    const { data: row, error: readErr } = await ctx.db
      .from("booking_drafts")
      .select("id,status,snap_service_name_es,snap_pro_name,snap_pro_zone,scheduled_date,scheduled_window,snap_price_dop,confirmed_at")
      .eq("id", draftId as string)
      .maybeSingle();
    if (readErr) throw new Error(`booking_drafts: ${readErr.message}`);
    if (!row) throw new Error("booking_drafts: draft not visible after prepare");
    const r = row as {
      id: string; status: string; snap_service_name_es: string; snap_pro_name: string; snap_pro_zone: string;
      scheduled_date: string; scheduled_window: DraftSnapshot["scheduled_window"]; snap_price_dop: number; confirmed_at: string | null;
    };
    const snapshot: DraftSnapshot = {
      id: r.id,
      status: r.status,
      service_name: r.snap_service_name_es,
      pro_name: r.snap_pro_name,
      zone: r.snap_pro_zone,
      scheduled_date: r.scheduled_date,
      scheduled_window: r.scheduled_window,
      total_dop: r.snap_price_dop,
      confirmed: r.confirmed_at !== null,
    };
    const approvalUrl = draftApprovalUrl(r.id);
    const text = `${draftSummaryText(snapshot)}\n\nAprobar en Listavy / Approve in Listavy: ${approvalUrl}`;
    return { text, data: { draft: snapshot, approval_url: approvalUrl, booked: false, paid: false } };
  },
});

async function municipalityForCity(db: SupabaseClient, city: City): Promise<string | null> {
  const list = await listMunicipalities(db);
  const hit = list.find((m) => m.legacyCity === city);
  return hit?.id ?? null;
}

export const listavyTools: ToolDef<ListavyCtx>[] = [
  searchServices as unknown as ToolDef<ListavyCtx>,
  getService as unknown as ToolDef<ListavyCtx>,
  searchPros as unknown as ToolDef<ListavyCtx>,
  getProProfile as unknown as ToolDef<ListavyCtx>,
  getBookingStatus as unknown as ToolDef<ListavyCtx>,
  startBooking as unknown as ToolDef<ListavyCtx>,
];

export type { ToolOutput };
