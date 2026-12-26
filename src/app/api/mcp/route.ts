import { listavyMcp } from "@/lib/mcp/server";

/** Listavy remote MCP endpoint (Streamable HTTP, stateless, OAuth 2.1 bearer tokens from Supabase Auth). Stage 1: read-only. */
export const maxDuration = 60;

export const POST = (req: Request) => listavyMcp().POST(req);
export const GET = () => listavyMcp().GET();
export const DELETE = () => listavyMcp().DELETE();
export const OPTIONS = () => listavyMcp().OPTIONS();
