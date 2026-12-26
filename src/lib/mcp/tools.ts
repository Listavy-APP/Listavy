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
];

export type { ToolOutput };
