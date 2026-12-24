import assert from "node:assert/strict";
import { checkReviewerLogin, constantTimeEqual } from "../../../supabase/functions/_shared/auth/reviewer-login.ts";

const env = { email: "listavyapp+playreview@gmail.com", code: "PlayRev-7Kx9-2026" };

// Correct email and code.
assert.deepEqual(checkReviewerLogin(env, { email: env.email, code: env.code }), { ok: true });

// Email is case-insensitive and trimmed.
assert.deepEqual(checkReviewerLogin(env, { email: "  ListavyApp+PlayReview@Gmail.com ", code: env.code }), { ok: true });

// Wrong code.
assert.deepEqual(checkReviewerLogin(env, { email: env.email, code: "wrong" }), { ok: false, reason: "mismatch" });
assert.deepEqual(checkReviewerLogin(env, { email: env.email, code: "PlayRev-7Kx9-2026 " }), { ok: false, reason: "mismatch" }, "code is exact, no trim");

// Wrong email, even with the right code.
assert.deepEqual(checkReviewerLogin(env, { email: "someone@example.com", code: env.code }), { ok: false, reason: "mismatch" });

// Missing or non-string input never matches.
assert.deepEqual(checkReviewerLogin(env, {}), { ok: false, reason: "mismatch" });
assert.deepEqual(checkReviewerLogin(env, { email: 123, code: env.code }), { ok: false, reason: "mismatch" });
assert.deepEqual(checkReviewerLogin(env, { email: env.email, code: null }), { ok: false, reason: "mismatch" });

// Missing server secrets refuse, even when the input is empty and matches an empty string.
assert.deepEqual(checkReviewerLogin({ email: undefined, code: env.code }, { email: "", code: env.code }), { ok: false, reason: "unset" });
assert.deepEqual(checkReviewerLogin({ email: env.email, code: null }, { email: env.email, code: "" }), { ok: false, reason: "unset" });
assert.deepEqual(checkReviewerLogin({ email: "", code: "" }, { email: "", code: "" }), { ok: false, reason: "unset" });

// Constant-time equality: same, different, different length, prefix.
assert.equal(constantTimeEqual("abc", "abc"), true);
assert.equal(constantTimeEqual("abc", "abd"), false);
assert.equal(constantTimeEqual("abc", "abcd"), false);
assert.equal(constantTimeEqual("abc", ""), false);
assert.equal(constantTimeEqual("", ""), true);

console.log("reviewer-login tests passed");
