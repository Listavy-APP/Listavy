/**
 * Agent discovery documents for listavy.com. Pure logic only: no I/O, no app imports.
 * Served by the route handlers under src/app. Additive: nothing here changes MCP tools or OAuth.
 */

export const ORIGIN = "https://listavy.com";
export const MCP_ENDPOINT = `${ORIGIN}/api/mcp`;
export const MCP_SERVER_CARD_URL = `${ORIGIN}/api/mcp/server-card`;
export const AI_CATALOG_URL = `${ORIGIN}/.well-known/ai-catalog.json`;
export const API_CATALOG_URL = `${ORIGIN}/.well-known/api-catalog`;
export const LLMS_TXT_URL = `${ORIGIN}/llms.txt`;

export const MCP_SERVER_NAME = "com.listavy/server";
export const MCP_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
/** SEP-2127 description limit. Honest about the split: catalog public, bookings OAuth only. */
export const MCP_DESCRIPTION_MAX = 100;
export const MCP_SERVER_DESCRIPTION =
  "Catálogo público de Listavy. Estado y preparación de reservas solo con OAuth.";

/** Representative Spanish queries for the AI catalog (2 to 5). */
export const AI_CATALOG_QUERIES = [
  "buscar servicios de plomería en Santo Domingo",
  "ver profesionales verificados",
  "consultar el estado de una reserva",
];

export const CONTENT_SIGNAL = "ai-train=no, search=yes, ai-input=yes";

export const HOME_LINK_HEADER = `<${AI_CATALOG_URL}>; rel="ai-catalog", <${API_CATALOG_URL}>; rel="api-catalog"`;

export function buildServerCard(version: string) {
  return {
    $schema: MCP_CARD_SCHEMA,
    name: MCP_SERVER_NAME,
    version,
    description: MCP_SERVER_DESCRIPTION,
    remotes: [{ type: "streamable-http", url: MCP_ENDPOINT }],
  };
}

export function buildAiCatalog() {
  return {
    specVersion: "1.0",
    host: { identifier: "listavy.com", displayName: "Listavy", url: ORIGIN },
    entries: [
      {
        identifier: "urn:air:listavy.com:mcp",
        displayName: "Listavy MCP",
        description:
          "Servicios a precio fijo y profesionales verificados en República Dominicana. Catálogo y estado en solo lectura. Preparar una reserva requiere iniciar sesión con OAuth; el cliente la aprueba y paga en Listavy.",
        type: "application/mcp-server-card+json",
        url: MCP_SERVER_CARD_URL,
        queries: AI_CATALOG_QUERIES,
      },
    ],
  };
}

/** RFC 9727 linkset. The anchor is the MCP endpoint; service-desc is the server card; service-doc is llms.txt. */
export function buildApiCatalog() {
  return {
    linkset: [
      {
        anchor: MCP_ENDPOINT,
        "service-desc": [{ href: MCP_SERVER_CARD_URL, type: "application/mcp-server-card+json" }],
        "service-doc": [{ href: LLMS_TXT_URL, type: "text/plain" }],
      },
    ],
  };
}

/** Production robots rules, with Content-Signal in every group (mirrors the existing group layout). */
export function buildRobotsTxt(opts: {
  production: boolean;
  aiCrawlers: readonly string[];
  disallow: readonly string[];
  sitemap: string;
}): string {
  if (!opts.production) return "User-agent: *\nDisallow: /\n";
  const group = (ua: string) =>
    [`User-agent: ${ua}`, `Content-Signal: ${CONTENT_SIGNAL}`, "Allow: /", ...opts.disallow.map((d) => `Disallow: ${d}`)].join("\n");
  const groups = [...opts.aiCrawlers.map(group), group("*")];
  return `${groups.join("\n\n")}\n\nSitemap: ${opts.sitemap}\n`;
}

/** True when the Accept header asks for text/markdown with a non-zero quality. */
export function wantsMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false;
  return accept.split(",").some((part) => {
    const [type, ...params] = part.trim().toLowerCase().split(";");
    if (type !== "text/markdown") return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    return !q || Number(q.slice(2)) > 0;
  });
}

/** Maps a public HTML path to its markdown rewrite target, or null when the path has no markdown form. */
export function markdownRewritePath(pathname: string): string | null {
  if (pathname === "/") return "/md";
  if (pathname === "/precios") return "/md/precios";
  const trade = /^\/servicios\/([a-z0-9_-]+)$/.exec(pathname);
  if (trade) return `/md/servicios/${trade[1]}`;
  return null;
}
