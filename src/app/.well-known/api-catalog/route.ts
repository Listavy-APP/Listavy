import { buildApiCatalog } from "@/lib/domain/agent-discovery";

/** API catalog (RFC 9727 linkset) for the MCP endpoint. */
export function GET() {
  return Response.json(buildApiCatalog(), {
    headers: {
      "Content-Type": "application/linkset+json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
