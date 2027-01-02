import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import type { Principal } from "@/lib/mcp-kit";

/**
 * Supabase Auth is the OAuth 2.1 authorization server (Authentication → OAuth Server). Its access tokens carry a
 * client_id claim. Only those are accepted, so a browser session token does not open the MCP endpoint.
 * Every tool call runs as the signed-in user under RLS. There is no service role in the MCP path.
 */
export function authorizationServer(): string {
  return `${supabaseUrl().replace(/\/+$/, "")}/auth/v1`;
}

export { principalFromClaims, type Claims } from "@/lib/domain/mcp-claims";
import { principalFromClaims, type Claims } from "@/lib/domain/mcp-claims";

/** Verifies the signature (JWKS), the claim rules, then that the session still exists (revocation takes effect at once). */
export async function verifyListavyToken(token: string): Promise<Principal | null> {
  const sb = createClient(supabaseUrl(), supabaseAnonKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getClaims(token);
  if (error || !data?.claims) return null;
  const principal = principalFromClaims(data.claims as Claims, token);
  if (!principal) return null;
  const live = await sb.auth.getUser(token);
  if (live.error || live.data.user?.id !== principal.subject) return null;
  return principal;
}

/** Data client acting as the agent: every query runs under RLS with auth.uid() = the token's subject. */
export function agentClient(token: string): SupabaseClient {
  return createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

/**
 * Anonymous client for the public catalog tools. Carries only the anon key, so RLS sees exactly what the public
 * website sees. Never used for booking status, which needs the caller's own token.
 */
export function anonClient(): SupabaseClient {
  return createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
