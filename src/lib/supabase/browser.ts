import { createBrowserClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import { mergeCookieView } from "@/lib/domain/session-cookies";
import { sessionCookieOptions } from "@/lib/supabase/cookies";

/**
 * Session cookies are written by the server, not by document.cookie. Script-written cookies get a short cap in
 * iOS WKWebView, so a signed-in user would be logged out about weekly. Reads still come from document.cookie.
 * Each write goes to /api/auth/session-cookies, which answers with Set-Cookie.
 */
const SESSION_WRITE_PATH = "/api/auth/session-cookies";

/** Writes not yet confirmed by the server. null means removed. Shared by every browser client on the page. */
const inFlightValues = new Map<string, string | null>();
const inFlightWrites = new Set<Promise<void>>();

function readDocumentCookies(): { name: string; value: string }[] {
  if (typeof document === "undefined") return [];
  return document.cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.includes("="))
    .map((part) => {
      const i = part.indexOf("=");
      const raw = part.slice(i + 1);
      let value = raw;
      try {
        value = decodeURIComponent(raw);
      } catch {
        // Keep the raw value when it is not URI-encoded.
      }
      return { name: part.slice(0, i), value };
    });
}

function queueServerWrite(cookies: { name: string; value: string; options?: { maxAge?: number } }[]): void {
  const written: [string, string | null][] = cookies.map((c) => [
    c.name,
    c.value === "" || c.options?.maxAge === 0 ? null : c.value,
  ]);
  for (const [name, value] of written) inFlightValues.set(name, value);

  const write = fetch(SESSION_WRITE_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({
      cookies: cookies.map((c) => ({
        name: c.name,
        value: c.value,
        options: { maxAge: c.options?.maxAge },
      })),
    }),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`session cookie write ${res.status}`);
      // The server answered with Set-Cookie, so the document now holds these values. Drop the overlay.
      for (const [name, value] of written) if (inFlightValues.get(name) === value) inFlightValues.delete(name);
    })
    .catch(() => {
      // Keep the overlay so this page still sees the session. The next flush or refresh writes it again.
    })
    .finally(() => {
      inFlightWrites.delete(write);
    });
  inFlightWrites.add(write);
}

/**
 * Waits until every session cookie write from this page has reached the server. Call it after a flow that
 * creates or ends a session, before navigating, so the next request carries the cookie.
 */
export async function flushSessionCookies(): Promise<void> {
  await Promise.allSettled([...inFlightWrites]);
}

/** Supabase client for Client Components. Uses the anon key plus the user's session. */
export function createSupabaseBrowserClient() {
  return createBrowserClient(supabaseUrl(), supabaseAnonKey(), {
    cookieOptions: sessionCookieOptions,
    cookies: {
      getAll: () => mergeCookieView(readDocumentCookies(), inFlightValues),
      setAll: queueServerWrite,
    },
  });
}
