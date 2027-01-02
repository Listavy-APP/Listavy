/**
 * OAuth claim rules for the MCP endpoint. Pure: no I/O, no app imports, so tests run under Node.
 * auth.ts verifies the signature and the session, then applies these rules.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Claims = { sub?: unknown; role?: unknown; aud?: unknown; client_id?: unknown; exp?: unknown; scope?: unknown };

export type ClaimPrincipal = { subject: string; clientId: string; token: string; scopes: string[]; expiresAt?: number };

/**
 * Accepts only an OAuth client token for a signed-in user, not expired. A browser or app session token has
 * no client_id claim, so it is refused here and never reaches a tool.
 */
export function principalFromClaims(claims: Claims | null | undefined, token: string): ClaimPrincipal | null {
  if (!claims) return null;
  const sub = typeof claims.sub === "string" ? claims.sub : "";
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const clientId = typeof claims.client_id === "string" ? claims.client_id.trim() : "";
  if (!UUID.test(sub) || claims.role !== "authenticated" || !aud.includes("authenticated") || !clientId) return null;
  const exp = typeof claims.exp === "number" ? claims.exp : undefined;
  if (exp !== undefined && exp * 1000 <= Date.now()) return null;
  const scopes = typeof claims.scope === "string" ? claims.scope.split(/\s+/).filter(Boolean) : [];
  return { subject: sub, clientId, token, scopes, expiresAt: exp };
}
