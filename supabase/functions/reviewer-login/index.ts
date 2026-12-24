// Listavy · reviewer-login
// Google Play reviewer bypass. ONE account (REVIEWER_LOGIN_EMAIL) may log in with a fixed code (REVIEWER_LOGIN_CODE).
// Any other email or code gets the same 401 as a failed email code. Nothing else changes.
// Deploy with JWT verification OFF (public endpoint, like stripe-webhook). Never logs the code or any token.
// Flow: check the secrets → admin generates a magic-link token for that user → server verifies it → returns a session.

import { createClient } from "npm:@supabase/supabase-js@2";
import { checkReviewerLogin } from "../_shared/auth/reviewer-login.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Same text the app shows for a failed email code (es.login.verifyFailed). Keep the two in step.
const FAILED = "El código no es válido o ya venció. Pide uno nuevo.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const env = {
    email: Deno.env.get("REVIEWER_LOGIN_EMAIL"),
    code: Deno.env.get("REVIEWER_LOGIN_CODE"),
  };
  if (!env.email || !env.code) return json({ error: "Servicio no disponible." }, 503);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: FAILED }, 401);
  }
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;

  const check = checkReviewerLogin(env, { email: input.email, code: input.code });
  if (!check.ok) return json({ error: FAILED }, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: env.email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) return json({ error: "Error interno." }, 500);

  const anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: verified, error: verifyError } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  const session = verified?.session;
  if (verifyError || !session) return json({ error: "Error interno." }, 500);

  return json({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: verified.user,
  });
});
