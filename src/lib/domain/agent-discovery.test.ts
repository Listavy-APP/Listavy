import assert from "node:assert/strict";
import {
  AI_CATALOG_QUERIES,
  CONTENT_SIGNAL,
  MCP_DESCRIPTION_MAX,
  MCP_ENDPOINT,
  MCP_SERVER_CARD_URL,
  MCP_SERVER_DESCRIPTION,
  buildAiCatalog,
  buildApiCatalog,
  buildRobotsTxt,
  buildServerCard,
  markdownRewritePath,
  wantsMarkdown,
} from "./agent-discovery.ts";
import { renderHomeMarkdown, renderPriceGuideMarkdown, renderTradeMarkdown } from "./markdown-pages.ts";

// Server card: SEP-2127 shape, honest description within the limit.
const card = buildServerCard("1.0.0");
assert.equal(card.name, "com.listavy/server");
assert.equal(card.$schema, "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json");
assert.ok(MCP_SERVER_DESCRIPTION.length <= MCP_DESCRIPTION_MAX, "description within 100 chars");
assert.match(card.description, /OAuth/);
assert.deepEqual(card.remotes, [{ type: "streamable-http", url: "https://listavy.com/api/mcp" }]);
assert.equal(MCP_SERVER_CARD_URL, "https://listavy.com/api/mcp/server-card");
assert.equal(MCP_ENDPOINT, "https://listavy.com/api/mcp");

// AI catalog: one MCP entry, 2 to 5 Spanish queries.
const catalog = buildAiCatalog();
assert.equal(catalog.entries.length, 1);
assert.equal(catalog.entries[0].identifier, "urn:air:listavy.com:mcp");
assert.equal(catalog.entries[0].type, "application/mcp-server-card+json");
assert.equal(catalog.entries[0].url, MCP_SERVER_CARD_URL);
assert.ok(AI_CATALOG_QUERIES.length >= 2 && AI_CATALOG_QUERIES.length <= 5);
assert.ok(AI_CATALOG_QUERIES.includes("buscar servicios de plomería en Santo Domingo"));

// API catalog: linkset anchored on the MCP endpoint.
assert.equal(buildApiCatalog().linkset[0].anchor, MCP_ENDPOINT);

// robots.txt: Content-Signal in every group; preview disallows everything.
const robots = buildRobotsTxt({
  production: true,
  aiCrawlers: ["GPTBot", "ClaudeBot"],
  disallow: ["/admin", "/pedir"],
  sitemap: "https://listavy.com/sitemap.xml",
});
assert.equal((robots.match(new RegExp(`Content-Signal: ${CONTENT_SIGNAL}`, "g")) ?? []).length, 3);
assert.match(robots, /User-agent: \*\nContent-Signal: ai-train=no, search=yes, ai-input=yes\nAllow: \/\nDisallow: \/admin/);
assert.match(robots, /Sitemap: https:\/\/listavy.com\/sitemap.xml\n$/);
assert.equal(
  buildRobotsTxt({ production: false, aiCrawlers: [], disallow: [], sitemap: "x" }),
  "User-agent: *\nDisallow: /\n",
);

// Accept negotiation.
assert.equal(wantsMarkdown("text/markdown"), true);
assert.equal(wantsMarkdown("text/html,application/xhtml+xml,*/*;q=0.8"), false);
assert.equal(wantsMarkdown("text/markdown;q=0"), false);
assert.equal(wantsMarkdown("text/html, text/markdown;q=0.9"), true);
assert.equal(wantsMarkdown(null), false);

// Rewrite map: only the three public pages have a markdown form.
assert.equal(markdownRewritePath("/"), "/md");
assert.equal(markdownRewritePath("/precios"), "/md/precios");
assert.equal(markdownRewritePath("/servicios/plomeria"), "/md/servicios/plomeria");
assert.equal(markdownRewritePath("/pedir"), null);
assert.equal(markdownRewritePath("/servicios/a/b"), null);

// Markdown renderers keep the given text and prices verbatim.
const home = renderHomeMarkdown({
  title: "Profesionales verificados en Santo Domingo",
  trust: ["Profesionales verificados"],
  servicesTitle: "Servicios",
  services: [{ name: "Plomería", href: "https://listavy.com/servicios/plomeria", price: "Desde RD$1,500" }],
  howTitle: "Cómo funciona",
  timeline: [{ who: "tu", text: "Describe el trabajo." }],
  timelineLabels: { tu: "TÚ", listavy: "LISTAVY" },
  whyTitle: "Por qué Listavy",
  why: [{ lead: "Precio claro", text: "Sin sorpresas." }],
  links: [{ label: "Guías de precios", href: "https://listavy.com/precios" }],
});
assert.match(home, /^# Profesionales verificados en Santo Domingo\n/);
assert.match(home, /- \[Plomería\]\(https:\/\/listavy.com\/servicios\/plomeria\) · Desde RD\$1,500/);
assert.match(home, /\*\*TÚ:\*\* Describe el trabajo\./);

const trade = renderTradeMarkdown({
  h1: "Plomería en Santo Domingo",
  intro: "Encuentre plomería verificada.",
  guarantee: { label: "Ver condiciones", href: "https://listavy.com/garantia", text: "Garantía Listavy de 30 días sobre la mano de obra." },
  ctaLabel: "Buscar y pedir cotización",
  ctaHref: "https://listavy.com/buscar?trade=plumber",
  listLabel: "Profesionales en esta categoría",
  listEmpty: "Todavía no hay profesionales publicados en esta categoría.",
  pros: [],
});
assert.match(trade, /Todavía no hay profesionales publicados/);

const prices = renderPriceGuideMarkdown({
  title: "Precios de referencia",
  intro: "Son rangos de referencia.",
  diagnosticLine: "Visita de diagnóstico: RD$500 – RD$1,000",
  diagnosticNote: "Si contratas la reparación, se descuenta del precio.",
  sections: [{ title: "Plomería", lines: ["**Precio típico:** RD$1,000 – RD$2,000"] }],
});
assert.match(prices, /## Plomería\n\n\*\*Precio típico:\*\* RD\$1,000 – RD\$2,000/);

console.log("agent-discovery tests passed");
