import { buildServerCard } from "@/lib/domain/agent-discovery";

/** MCP Server Card (SEP-2127) for the Listavy endpoint. Static: no data, no auth. */
export function GET() {
  return Response.json(buildServerCard("1.0.0"), {
    headers: {
      "Content-Type": "application/mcp-server-card+json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
