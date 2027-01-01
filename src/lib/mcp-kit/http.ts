/**
 * Remote MCP kit: HTTP helpers for an OAuth-protected Streamable HTTP endpoint (MCP authorization spec, RFC 9728).
 * Product-agnostic: nothing here knows about Onkiu. Listavy clones src/lib/mcp-kit as is.
 */

/** "Authorization: Bearer <token>" → token, or null. */
export function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** CORS for a bearer-token API (no cookies are read, so any origin is safe). Browser MCP clients need it. */
export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The MCP endpoint's resource id and where its metadata lives (path-inserted per RFC 9728 §3.1). */
export function resourceUrls(origin: string, mcpPath: string): { resource: string; metadataUrl: string } {
  const o = origin.replace(/\/+$/, "");
  return { resource: `${o}${mcpPath}`, metadataUrl: `${o}/.well-known/oauth-protected-resource${mcpPath}` };
}

/**
 * 401 that tells an MCP client where to start OAuth: WWW-Authenticate carries resource_metadata (MCP auth spec).
 * error is "invalid_token" when a token was sent but is not accepted.
 */
export function unauthorized(metadataUrl: string, error?: "invalid_token", description?: string): Response {
  const parts = [`resource_metadata="${metadataUrl}"`];
  if (error) parts.push(`error="${error}"`);
  if (description) parts.push(`error_description="${description.replace(/"/g, "'")}"`);
  return withCors(new Response(JSON.stringify({ error: error ?? "unauthorized", error_description: description ?? "Bearer token required" }), {
    status: 401,
    headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer ${parts.join(", ")}` },
  }));
}

export type ProtectedResourceMetadata = {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: string[];
  scopes_supported?: string[];
  resource_name?: string;
  resource_documentation?: string;
};

/** RFC 9728 document served at /.well-known/oauth-protected-resource[/<mcp path>]. */
export function protectedResourceMetadata(opts: { resource: string; authorizationServer: string; scopes?: string[]; name?: string; docs?: string }): ProtectedResourceMetadata {
  return {
    resource: opts.resource,
    authorization_servers: [opts.authorizationServer],
    bearer_methods_supported: ["header"],
    ...(opts.scopes ? { scopes_supported: opts.scopes } : {}),
    ...(opts.name ? { resource_name: opts.name } : {}),
    ...(opts.docs ? { resource_documentation: opts.docs } : {}),
  };
}

/** Public origin of the request (Vercel sets x-forwarded-*), so preview and production each advertise themselves. */
export function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/**
 * True when an anonymous (no token) request includes a tools/call that needs a token: a tool that is not public,
 * or a name that is unknown. Handles a single JSON-RPC message or a batch. Anything else passes.
 */
export function anonymousBlocked(body: unknown, tools: ReadonlyArray<{ name: string; public?: boolean }>): boolean {
  const messages = Array.isArray(body) ? body : [body];
  for (const msg of messages) {
    if (typeof msg !== "object" || msg === null) continue;
    const m = msg as { method?: unknown; params?: { name?: unknown } };
    if (m.method !== "tools/call") continue;
    const name = typeof m.params?.name === "string" ? m.params.name : "";
    const tool = tools.find((t) => t.name === name);
    if (!tool || tool.public !== true) return true;
  }
  return false;
}

/**
 * True when the Accept header lists both application/json and text/event-stream (MCP Streamable HTTP).
 * Same substring rule the SDK applies, so the check matches what the transport would have accepted.
 */
export function acceptsMcp(req: Request): boolean {
  const accept = req.headers.get("accept") ?? "";
  return accept.includes("application/json") && accept.includes("text/event-stream");
}

/**
 * Clean 406 for a client that did not send the MCP Accept headers. Returned before the transport runs, so the SDK's
 * onerror does not raise an error-level event for a client mistake. Same body the SDK returns.
 */
export function notAcceptable(): Response {
  return withCors(new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Not Acceptable: Client must accept both application/json and text/event-stream" }, id: null }), {
    status: 406,
    headers: { "Content-Type": "application/json" },
  }));
}

/** True when a parsed JSON-RPC body (single message or batch) contains an initialize request. Mirrors the SDK's check. */
export function isInitializeBody(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  return messages.some((m) => typeof m === "object" && m !== null && (m as { method?: unknown }).method === "initialize");
}

/**
 * 400 for an Mcp-Protocol-Version header the server does not support, in the SDK's own shape. Returned before the
 * transport runs, so the SDK's onerror does not raise an error-level event for a client mistake.
 * Null when the header is absent or supported: those requests go to the SDK unchanged.
 */
export function unsupportedProtocolVersion(header: string | null, supported: readonly string[]): Response | null {
  if (header === null || supported.includes(header)) return null;
  const message = `Bad Request: Unsupported protocol version: ${header} (supported versions: ${supported.join(", ")})`;
  return withCors(new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  }));
}
