import { connection } from "next/server";
import { MCP_CORS_HEADERS } from "@/lib/mcp-kit";
import { authorizationServer } from "@/lib/mcp/auth";

/** Relays Supabase Auth's RFC 8414 document on the resource origin. Supabase is the authorization server. */

export async function GET() {
  await connection();
  const as = new URL(authorizationServer());
  const res = await fetch(`${as.origin}/.well-known/oauth-authorization-server${as.pathname}`, { cache: "no-store" }).catch(() => null);
  if (!res || !res.ok) return Response.json({ error: "authorization_server_unavailable" }, { status: 502, headers: MCP_CORS_HEADERS });
  return Response.json(await res.json(), { headers: { ...MCP_CORS_HEADERS, "Cache-Control": "public, max-age=300" } });
}
