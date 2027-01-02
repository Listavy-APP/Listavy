import { createMcpHandler, requestOrigin } from "@/lib/mcp-kit";
import { agentClient, anonClient, verifyListavyToken } from "./auth";
import { listavyTools, type ListavyCtx } from "./tools";

export const MCP_PATH = "/api/mcp";

export const INSTRUCTIONS = [
  "Listavy es la plataforma de servicios del hogar en República Dominicana. Las herramientas de catálogo y de estado son de solo lectura. start_booking solo prepara una reserva.",
  "Regla: solo muestra servicios y precios que devuelven las herramientas. Nunca inventes servicios, precios ni profesionales.",
  "Listavy no envía mensajes ni cobra por ti. start_booking solo prepara la reserva: el usuario la revisa, la aprueba y paga dentro de Listavy.",
  "Responde en el idioma del usuario (español por defecto).",
  "—",
  "Listavy is the home-services marketplace in the Dominican Republic. Catalog and status tools are read-only. start_booking only prepares a booking.",
  "Rule: show only services and prices the tools return. Never invent services, prices or professionals.",
  "Listavy does not send messages or charge for you. start_booking only prepares a booking: the user reviews, approves and pays inside Listavy.",
  "Services and pros are public and need no sign-in. Booking status and start_booking need the user to sign in.",
].join("\n");

/** Listavy's endpoint for one request. Stateless, OAuth 2.1 bearer tokens from Supabase Auth. */
export function listavyMcp() {
  return createMcpHandler<ListavyCtx>({
    name: "listavy",
    version: "1.0.0",
    instructions: INSTRUCTIONS,
    path: MCP_PATH,
    verify: verifyListavyToken,
    context: async (principal) => ({ db: agentClient(principal.token) }),
    anonymousContext: async () => ({ db: anonClient() }),
    tools: listavyTools,
    genericError: "Algo salió mal. Intenta de nuevo. Something went wrong. Try again.",
    onError: (e, tool) => {
      console.error("[mcp] tool failed", tool, (e as Error)?.message);
    },
  });
}

export { requestOrigin };
