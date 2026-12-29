import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import { sessionCookieOptions, withSessionMaxAge } from "@/lib/supabase/cookies";
import { HOME_LINK_HEADER, markdownRewritePath, wantsMarkdown } from "@/lib/domain/agent-discovery";

/** Routes that need a signed-in user. Each page also checks, as a second layer. */
// Browsing (/buscar, /pro/[id]) is public. Applying and account pages need sign-in.
const PROTECTED_PREFIXES = ["/cuenta", "/pro/registro", "/pro/estado", "/pro/solicitudes", "/pedir", "/trabajos"];

/** Adds Accept to Vary without replacing the values Next already sets. */
function addVaryAccept(headers: Headers) {
  const tokens = (headers.get("vary") ?? "").split(",").map((t) => t.trim().toLowerCase());
  if (!tokens.includes("accept")) headers.append("Vary", "Accept");
}

/**
 * Refreshes the Supabase session cookie and redirects anonymous visitors
 * away from protected routes. This is an optimistic check. RLS remains the
 * real access control.
 */
export async function proxy(request: NextRequest) {
  // Public pages with a markdown form: Accept: text/markdown is served by rewrite (same URL). Anonymous, no session work.
  const pathname = request.nextUrl.pathname;
  const markdownPath = markdownRewritePath(pathname);
  if (markdownPath && wantsMarkdown(request.headers.get("accept"))) {
    const url = request.nextUrl.clone();
    url.pathname = markdownPath;
    const rewrite = NextResponse.rewrite(url);
    addVaryAccept(rewrite.headers);
    rewrite.headers.set("Cache-Control", "private, no-cache");
    if (pathname === "/") rewrite.headers.set("Link", HOME_LINK_HEADER);
    return rewrite;
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookieOptions: sessionCookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, withSessionMaxAge(options)),
        );
      },
    },
  });

  const { data } = await supabase.auth.getUser();
  const isProtected = PROTECTED_PREFIXES.some((p) => request.nextUrl.pathname.startsWith(p));

  if (isProtected && !data.user) {
    // Keep the full destination (path and query, e.g. /pedir?pro=<ids>) so sign-in returns there.
    const next = request.nextUrl.pathname + request.nextUrl.search;
    const redirect = NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, request.url));
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  // HTML variant of the negotiated pages, and the home Link header (RFC 8288) for agents.
  if (markdownPath) addVaryAccept(response.headers);
  if (pathname === "/") response.headers.set("Link", HOME_LINK_HEADER);
  return response;
}

export const config = {
  matcher: [
    // Skip static files, the PWA manifest, the service worker, the llms.txt summary, and /.well-known/ (Digital Asset Links).
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|brand/|icon-192.png|icon-512.png|icon-maskable-512.png|apple-touch-icon.png|llms.txt|\\.well-known/).*)",
  ],
};
