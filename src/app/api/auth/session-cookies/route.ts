import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { supabaseUrl } from "@/lib/env";
import { isSameOriginWrite, parseSessionWrites, projectRefFromUrl, publicOriginOf } from "@/lib/domain/session-cookies";

/**
 * Sets this project's Supabase session cookies with Set-Cookie. Same-origin JSON only. The browser client posts
 * here instead of writing document.cookie, so the cookies are server-written (see src/lib/supabase/browser.ts).
 * Names are limited to this project's session cookies. Attributes are fixed by the server (see session-cookies.ts).
 */
export async function POST(request: Request) {
  const ref = projectRefFromUrl(supabaseUrl());
  if (!ref) return new NextResponse(null, { status: 500 });

  const expectedOrigin = publicOriginOf(request.headers, request.url);
  if (!isSameOriginWrite(request.headers.get("origin"), request.headers.get("sec-fetch-site"), expectedOrigin)) {
    return new NextResponse(null, { status: 403 });
  }
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return new NextResponse(null, { status: 415 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const parsed = parseSessionWrites(body, ref);
  if (!parsed.ok) return new NextResponse(null, { status: 400 });

  // Secure follows the request scheme, so the client cannot turn it off.
  const secure = expectedOrigin.startsWith("https://");
  const store = await cookies();
  for (const w of parsed.writes) {
    store.set(w.name, w.value, { path: "/", sameSite: "lax", secure, httpOnly: false, maxAge: w.maxAge });
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
