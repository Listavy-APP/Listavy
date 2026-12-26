import { MCP_CORS_HEADERS, protectedResourceMetadata, requestOrigin, resourceUrls } from "@/lib/mcp-kit";
import { authorizationServer } from "@/lib/mcp/auth";
import { MCP_PATH } from "@/lib/mcp/server";

/** RFC 9728 metadata for the MCP endpoint, at /.well-known/oauth-protected-resource[/api/mcp]. */

export async function GET(req: Request) {
  const origin = requestOrigin(req);
  const body = protectedResourceMetadata({
    resource: resourceUrls(origin, MCP_PATH).resource,
    authorizationServer: authorizationServer(),
    name: "Listavy",
    docs: origin,
  });
  return Response.json(body, { headers: { ...MCP_CORS_HEADERS, "Cache-Control": "public, max-age=300" } });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}
