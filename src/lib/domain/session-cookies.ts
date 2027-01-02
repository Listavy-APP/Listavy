/**
 * Rules for writing Supabase session cookies from the server. Pure: no I/O, no app imports, so tests run under Node.
 * Why: script-written cookies (document.cookie) get a short cap in iOS WKWebView. Cookies set by a server response
 * (Set-Cookie) are written by the server, so the browser keeps them for the full lifetime.
 */

/** Session cookie lifetime. 400 days is the longest max-age browsers honor. Same value as before the move. */
export const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

export type CookieWrite = { name: string; value: string; maxAge: number };

/** The project ref is the first label of the Supabase URL host (https://<ref>.supabase.co). */
export function projectRefFromUrl(url: string): string | null {
  try {
    const ref = new URL(url).hostname.split(".")[0] ?? "";
    return /^[a-z0-9]{8,32}$/.test(ref) ? ref : null;
  } catch {
    return null;
  }
}

/** Only this project's session cookies: the auth token, its chunks (.0, .1), and the PKCE verifier. */
export function isSessionCookieName(name: string, ref: string): boolean {
  if (!/^[a-z0-9]{8,32}$/.test(ref)) return false;
  return new RegExp(`^sb-${ref}-auth-token(-code-verifier)?(\\.\\d{1,2})?$`).test(name);
}

/**
 * The public origin of this request: the forwarded host and scheme when a proxy set them (Vercel does),
 * otherwise the host and scheme of the request itself. A browser on the public site sends this as Origin.
 */
export function publicOriginOf(headers: { get(name: string): string | null }, requestUrl: string): string {
  const fallback = new URL(requestUrl);
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? fallback.host).split(",")[0].trim();
  const proto = (headers.get("x-forwarded-proto") ?? fallback.protocol.replace(":", "")).split(",")[0].trim();
  return `${proto}://${host}`;
}

/**
 * Same-origin only. Origin must match. With no Origin, Sec-Fetch-Site must say same-origin.
 * A cross-site page cannot set a session cookie on this origin through this route.
 */
export function isSameOriginWrite(origin: string | null, secFetchSite: string | null, expectedOrigin: string): boolean {
  if (origin !== null) return origin === expectedOrigin;
  return secFetchSite === "same-origin";
}

const VALUE = /^[A-Za-z0-9._~%\-]*$/;
const MAX_WRITES = 8;
const MAX_VALUE = 4096;

/**
 * Validates the body the browser sends and returns the exact writes to perform.
 * Attributes are fixed by the server: path /, SameSite Lax, not HttpOnly (the browser reads it, as before),
 * Max-Age capped at the session lifetime. Secure is decided by the route from the request scheme, not by the client.
 */
export function parseSessionWrites(body: unknown, ref: string): { ok: true; writes: CookieWrite[] } | { ok: false; reason: string } {
  if (typeof body !== "object" || body === null) return { ok: false, reason: "body" };
  const list = (body as { cookies?: unknown }).cookies;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_WRITES) return { ok: false, reason: "count" };
  const writes: CookieWrite[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) return { ok: false, reason: "item" };
    const { name, value, options } = item as { name?: unknown; value?: unknown; options?: unknown };
    if (typeof name !== "string" || !isSessionCookieName(name, ref)) return { ok: false, reason: "name" };
    if (typeof value !== "string" || value.length > MAX_VALUE || !VALUE.test(value)) return { ok: false, reason: "value" };
    const opts = (typeof options === "object" && options !== null ? options : {}) as { maxAge?: unknown };
    const maxAge =
      typeof opts.maxAge === "number" && Number.isInteger(opts.maxAge) && opts.maxAge >= 0
        ? Math.min(opts.maxAge, SESSION_COOKIE_MAX_AGE)
        : SESSION_COOKIE_MAX_AGE;
    writes.push({ name, value, maxAge });
  }
  return { ok: true, writes };
}

/**
 * The cookie view the browser client reads: document cookies, with writes still in flight laid on top.
 * A null overlay value means the cookie was removed.
 */
export function mergeCookieView(
  documentCookies: { name: string; value: string }[],
  inFlight: ReadonlyMap<string, string | null>,
): { name: string; value: string }[] {
  const out = new Map<string, string>();
  for (const c of documentCookies) out.set(c.name, c.value);
  for (const [name, value] of inFlight) {
    if (value === null) out.delete(name);
    else out.set(name, value);
  }
  return [...out].map(([name, value]) => ({ name, value }));
}
