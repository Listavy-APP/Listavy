import assert from "node:assert/strict";
import {
  bookingStatusText,
  formatDop,
  isUuid,
  proOut,
  selectActiveServices,
  serviceDetailText,
  serviceListText,
  toServiceOut,
  type ServiceRow,
} from "./mcp-listavy.ts";

const rows: ServiceRow[] = [
  { id: "00000000-0000-4000-8000-000000000001", trade: "plumber", slug: "a", name_es: "Destape", includes_es: "Destape de tubería de cocina o baño, sin desarmar pared.", price_dop: 1500, active: true, sort_order: 20 },
  { id: "00000000-0000-4000-8000-000000000002", trade: "plumber", slug: "b", name_es: "Inactivo", includes_es: "Servicio que está desactivado en el catálogo.", price_dop: 900, active: false, sort_order: 1 },
  { id: "00000000-0000-4000-8000-000000000003", trade: "electrician", slug: "c", name_es: "Toma", includes_es: "Instalación de una toma eléctrica estándar en pared.", price_dop: 2200, active: true, sort_order: 10 },
  { id: "00000000-0000-4000-8000-000000000004", trade: "plumber", slug: "d", name_es: "Llave", includes_es: "Cambio de llave de lavamanos, incluye material básico.", price_dop: 1200, active: true, sort_order: 10 },
];

// Only active services, in sort order, and the trade filter applies.
assert.deepEqual(selectActiveServices(rows, "plumber").map((r) => r.name_es), ["Llave", "Destape"]);
assert.deepEqual(selectActiveServices(rows).map((r) => r.slug), ["d", "c", "a"]);
assert.equal(selectActiveServices(rows, "painter").length, 0, "an unknown trade returns nothing, never invented services");

// Price is shown exactly as stored, with grouping.
assert.equal(formatDop(1500), "RD$1,500");
assert.equal(formatDop(2200.4), "RD$2,200");
const out = toServiceOut(rows[0]);
assert.equal(out.price_text, "RD$1,500");
assert.equal(out.trade_label, "Plomería");
assert.equal(out.price_dop, 1500);

// The list answer names every service with its exact price; an empty answer forbids inventing.
assert.match(serviceListText([out]), /Destape · Plomería · RD\$1,500/);
assert.match(serviceListText([], "en"), /Do not invent any/);
assert.match(serviceListText([], "es"), /No inventes ninguno/);

// Detail answer carries the scope text verbatim.
assert.match(serviceDetailText(out), /Qué incluye:\nDestape de tubería de cocina o baño, sin desarmar pared\./);

// Booking status: known values translate, unknown values are shown raw, never guessed.
assert.equal(bookingStatusText("in_progress").en, "In progress");
assert.equal(bookingStatusText("quoted").es, "Cotizado");
assert.equal(bookingStatusText("mystery_state").es, "Estado: mystery_state");
assert.equal(bookingStatusText("mystery_state").en, "Status: mystery_state");

// UUID check.
assert.equal(isUuid("00000000-0000-4000-8000-000000000001"), true);
assert.equal(isUuid("not-a-uuid"), false);
assert.equal(isUuid(42), false);

// Pro card: no phone or private fields leak; demo flag is not part of the output.
const card = {
  id: "00000000-0000-4000-8000-0000000000aa",
  full_name: "Carlos Pérez",
  trade: "electrician",
  zone: "Naco",
  price_min_dop: 1000,
  price_max_dop: 2500,
  price_unit: "per_job",
  available: true,
  is_demo: false,
  phone: "+18095550000",
} as unknown as Parameters<typeof proOut>[0];
const pro = proOut(card, true);
assert.equal(pro.price_range_text, "RD$1,000 – RD$2,500");
assert.equal(pro.verified, true);
assert.equal("phone" in pro, false, "phone numbers never leave the MCP output");
assert.equal("is_demo" in pro, false);

// Kit: anonymous requests may call only public tools. Anything else, or an unknown name, needs a token.
import { anonymousBlocked } from "../mcp-kit/http.ts";
const kitTools = [
  { name: "search_services", public: true },
  { name: "get_booking_status" },
];
const call = (name: string) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } });
assert.equal(anonymousBlocked(call("search_services"), kitTools), false, "public tool passes without a token");
assert.equal(anonymousBlocked(call("get_booking_status"), kitTools), true, "protected tool needs a token");
assert.equal(anonymousBlocked(call("unknown_tool"), kitTools), true, "unknown tool needs a token");
assert.equal(anonymousBlocked([call("search_services"), call("get_booking_status")], kitTools), true, "a batch with one protected call is blocked");
assert.equal(anonymousBlocked({ jsonrpc: "2.0", id: 1, method: "tools/list" }, kitTools), false, "tools/list passes");
assert.equal(anonymousBlocked({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, kitTools), false, "initialize passes");
// Default is protected: a tool that never sets the flag (Onkiu) is blocked for anonymous callers.
assert.equal(anonymousBlocked(call("draft_followup"), [{ name: "draft_followup" }]), true);

console.log("mcp-listavy tests passed");
