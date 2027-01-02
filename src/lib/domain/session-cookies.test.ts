import assert from "node:assert/strict";
import {
  SESSION_COOKIE_MAX_AGE,
  isSameOriginWrite,
  isSessionCookieName,
  mergeCookieView,
  parseSessionWrites,
  projectRefFromUrl,
  publicOriginOf,
} from "./session-cookies.ts";

const REF = "abcdefghijklmnop";
const NAME = `sb-${REF}-auth-token`;

// Project ref from the Supabase URL.
assert.equal(projectRefFromUrl(`https://${REF}.supabase.co`), REF);
assert.equal(projectRefFromUrl("http://127.0.0.1:9"), null);
assert.equal(projectRefFromUrl("not a url"), null);

// Only this project's session cookies are accepted.
assert.equal(isSessionCookieName(NAME, REF), true);
assert.equal(isSessionCookieName(`${NAME}.0`, REF), true);
assert.equal(isSessionCookieName(`${NAME}.1`, REF), true);
assert.equal(isSessionCookieName(`${NAME}-code-verifier`, REF), true);
assert.equal(isSessionCookieName(`sb-zzzzzzzzzzzzzzzz-auth-token`, REF), false, "other project");
assert.equal(isSessionCookieName("session", REF), false);
assert.equal(isSessionCookieName(`${NAME}.123`, REF), false, "chunk index too long");

// Same-origin only.
const ORIGIN = "https://listavy.com";
assert.equal(isSameOriginWrite(ORIGIN, null, ORIGIN), true);
assert.equal(isSameOriginWrite(null, "same-origin", ORIGIN), true);
assert.equal(isSameOriginWrite("https://evil.example", "cross-site", ORIGIN), false);
assert.equal(isSameOriginWrite("https://evil.example", null, ORIGIN), false);
assert.equal(isSameOriginWrite(null, "cross-site", ORIGIN), false);
assert.equal(isSameOriginWrite(null, null, ORIGIN), false, "no origin and no fetch metadata is refused");

// Body validation and fixed attributes.
const good = parseSessionWrites({ cookies: [{ name: NAME, value: "base64-abc_DEF-123", options: { maxAge: 10, secure: true } }] }, REF);
assert.equal(good.ok, true);
if (good.ok) {
  assert.equal(good.writes[0].maxAge, 10, "client maxAge honored below the cap");
}
const capped = parseSessionWrites({ cookies: [{ name: NAME, value: "x", options: { maxAge: 10 ** 12 } }] }, REF);
assert.equal(capped.ok && capped.writes[0].maxAge, SESSION_COOKIE_MAX_AGE, "maxAge capped at 400 days");
const defaulted = parseSessionWrites({ cookies: [{ name: NAME, value: "x" }] }, REF);
assert.equal(defaulted.ok && defaulted.writes[0].maxAge, SESSION_COOKIE_MAX_AGE);
const removal = parseSessionWrites({ cookies: [{ name: NAME, value: "", options: { maxAge: 0 } }] }, REF);
assert.equal(removal.ok && removal.writes[0].maxAge, 0, "removal keeps maxAge 0");

assert.equal(parseSessionWrites(null, REF).ok, false);
assert.equal(parseSessionWrites({ cookies: [] }, REF).ok, false);
assert.equal(parseSessionWrites({ cookies: new Array(9).fill({ name: NAME, value: "x" }) }, REF).ok, false, "too many writes");
assert.equal(parseSessionWrites({ cookies: [{ name: "theme", value: "dark" }] }, REF).ok, false, "foreign cookie name");
assert.equal(parseSessionWrites({ cookies: [{ name: NAME, value: "a;Path=/evil" }] }, REF).ok, false, "value with attributes");
assert.equal(parseSessionWrites({ cookies: [{ name: NAME, value: "x".repeat(4097) }] }, REF).ok, false, "oversized value");
assert.equal(parseSessionWrites({ cookies: [{ name: NAME, value: "x", options: { maxAge: -1 } }] }, REF).ok, true, "bad maxAge falls back to cap");

// Browser read view: document cookies with in-flight writes on top; null removes.
const view = mergeCookieView(
  [{ name: NAME, value: "old" }, { name: "other", value: "1" }],
  new Map<string, string | null>([[NAME, "new"], ["other", null]]),
);
assert.deepEqual(view, [{ name: NAME, value: "new" }]);
assert.deepEqual(mergeCookieView([], new Map()), []);

// Public origin: forwarded headers win (proxy in front), otherwise the request itself.
const hdrs = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
assert.equal(publicOriginOf(hdrs({ "x-forwarded-host": "listavy.com", "x-forwarded-proto": "https", host: "internal:3000" }), "http://internal:3000/api/x"), "https://listavy.com");
assert.equal(publicOriginOf(hdrs({ host: "localhost:3999" }), "http://localhost:3999/api/x"), "http://localhost:3999");
assert.equal(publicOriginOf(hdrs({ "x-forwarded-host": "listavy.com, other", "x-forwarded-proto": "https, http" }), "http://x/"), "https://listavy.com");
