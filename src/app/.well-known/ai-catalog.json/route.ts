import { buildAiCatalog } from "@/lib/domain/agent-discovery";

/** AI Catalog (ARD) listing the Listavy MCP server card. */
export function GET() {
  return Response.json(buildAiCatalog(), {
    headers: {
      "Content-Type": "application/ai-catalog+json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
