/**
 * Remote MCP kit: one Streamable HTTP endpoint behind OAuth 2.1 bearer tokens. Product-agnostic.
 *
 * Stateless by design (serverless): every POST builds a fresh server, answers in JSON, and keeps nothing in memory.
 * The product plugs in: how to verify a token, how to build the per-agent context, the tools, and the gate.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { acceptsMcp, anonymousBlocked, bearerToken, isInitializeBody, MCP_CORS_HEADERS, notAcceptable, requestOrigin, resourceUrls, unauthorized, unsupportedProtocolVersion, withCors } from "./http";
import { registerTools, type Gate, type ToolDef } from "./tools";

export type Principal = { subject: string; clientId: string; token: string; scopes: string[]; expiresAt?: number };

export type McpEndpoint<Ctx> = {
  name: string;
  version: string;
  /** Server instructions shown to the assistant at initialize. */
  instructions?: string;
  /** Path the endpoint is served at, e.g. "/api/mcp". */
  path: string;
  /** Validates the bearer token. null = 401 invalid_token. Never throws for a bad token. */
  verify: (token: string) => Promise<Principal | null>;
  /** Per-request context for the verified principal (data client, plan, language…). Built lazily, once. */
  context: (principal: Principal) => Promise<Ctx>;
  /**
   * Optional. When set, requests without a token are served with this context, but only for tools marked public.
   * Unset (default, e.g. Onkiu): a request without a token gets 401, exactly as before.
   */
  anonymousContext?: () => Promise<Ctx>;
  tools: ToolDef<Ctx>[];
  gate?: Gate<Ctx>;
  onError?: (e: unknown, tool: string) => void;
  genericError?: string;
};

export function createMcpHandler<Ctx>(ep: McpEndpoint<Ctx>) {
  const metadataUrlFor = (req: Request) => resourceUrls(requestOrigin(req), ep.path).metadataUrl;

  async function POST(req: Request): Promise<Response> {
    const token = bearerToken(req);
    if (!token) {
      if (!ep.anonymousContext) return unauthorized(metadataUrlFor(req));
      const body = await req.clone().json().catch(() => null);
      if (anonymousBlocked(body, ep.tools)) return unauthorized(metadataUrlFor(req));
      const anonCtx = ep.anonymousContext;
      return serve(req, () => anonCtx(), undefined);
    }
    const principal = await ep.verify(token).catch(() => null);
    if (!principal) return unauthorized(metadataUrlFor(req), "invalid_token", "The access token is invalid or expired");

    let ctx: Promise<Ctx> | null = null;
    const getCtx = () => (ctx ??= ep.context(principal));
    return serve(req, getCtx, principal);
  }

  async function serve(req: Request, getCtx: () => Promise<Ctx>, principal: Principal | undefined): Promise<Response> {
    // Refuse a client that lacks the Accept headers before the SDK runs: its onerror would log a client error as a server error.
    if (!acceptsMcp(req)) return notAcceptable();
    // Same for an unsupported Mcp-Protocol-Version on a non-initialize POST. The SDK checks it only there, so initialize is exempt.
    if (req.method === "POST") {
      const body = await req.clone().json().catch(() => null);
      if (!isInitializeBody(body)) {
        const bad = unsupportedProtocolVersion(req.headers.get("mcp-protocol-version"), SUPPORTED_PROTOCOL_VERSIONS);
        if (bad) return bad;
      }
    }
    const server = new McpServer({ name: ep.name, version: ep.version }, { capabilities: { tools: {} }, ...(ep.instructions ? { instructions: ep.instructions } : {}) });
    registerTools(server, ep.tools, getCtx, { gate: ep.gate, onError: ep.onError, genericError: ep.genericError });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      const res = await transport.handleRequest(req, principal ? {
        authInfo: { token: principal.token, clientId: principal.clientId, scopes: principal.scopes, expiresAt: principal.expiresAt, extra: { subject: principal.subject } },
      } : undefined);
      return withCors(res);
    } finally {
      await server.close().catch(() => {});
    }
  }

  /** Stateless server: no standalone SSE stream and no sessions to delete. */
  async function notAllowed(): Promise<Response> {
    return withCors(new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }), {
      status: 405,
      headers: { "Content-Type": "application/json", Allow: "POST, OPTIONS" },
    }));
  }

  async function OPTIONS(): Promise<Response> {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  }

  return { POST, GET: notAllowed, DELETE: notAllowed, OPTIONS };
}
