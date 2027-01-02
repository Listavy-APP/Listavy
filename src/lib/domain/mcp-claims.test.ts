import assert from "node:assert/strict";
import { principalFromClaims } from "./mcp-claims.ts";

const SUB = "00000000-0000-0000-0000-000000000001";
const base = { sub: SUB, role: "authenticated", aud: "authenticated", client_id: "client-abc", exp: Math.floor(Date.now() / 1000) + 600 };

// OAuth client token for a signed-in user: accepted.
const ok = principalFromClaims(base, "tok");
assert.ok(ok);
assert.equal(ok.subject, SUB);
assert.equal(ok.clientId, "client-abc");

// App or browser session token: no client_id claim, refused.
const appSession: Partial<typeof base> = { ...base };
delete appSession.client_id;
assert.equal(principalFromClaims(appSession, "tok"), null);
assert.equal(principalFromClaims({ ...base, client_id: "   " }, "tok"), null);

// Anonymous: no claims at all.
assert.equal(principalFromClaims(null, ""), null);
assert.equal(principalFromClaims(undefined, ""), null);

// Wrong role, wrong audience, non-UUID subject, expired.
assert.equal(principalFromClaims({ ...base, role: "anon" }, "tok"), null);
assert.equal(principalFromClaims({ ...base, aud: "other" }, "tok"), null);
assert.equal(principalFromClaims({ ...base, sub: "not-a-uuid" }, "tok"), null);
assert.equal(principalFromClaims({ ...base, exp: Math.floor(Date.now() / 1000) - 5 }, "tok"), null);
