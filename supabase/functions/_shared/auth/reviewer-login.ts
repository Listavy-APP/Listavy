// Play reviewer login check. Pure: no Deno or npm imports, so the domain tests can run under Node.
// Matches one account only: the email and code must both equal the server secrets.
// Compare is constant-time so a wrong guess leaks nothing about how close it was.

export type ReviewerCheck = { ok: true } | { ok: false; reason: "unset" | "mismatch" };

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** Constant-time string equality. Walks the longer length so the loop time does not depend on where a mismatch sits. */
export function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function checkReviewerLogin(
  env: { email?: string | null; code?: string | null },
  input: { email?: unknown; code?: unknown },
): ReviewerCheck {
  const envEmail = normalizeEmail(env.email ?? "");
  const envCode = env.code ?? "";
  if (envEmail === "" || envCode === "") return { ok: false, reason: "unset" };

  const email = typeof input.email === "string" ? normalizeEmail(input.email) : "";
  const code = typeof input.code === "string" ? input.code : "";
  const emailOk = constantTimeEqual(email, envEmail);
  const codeOk = constantTimeEqual(code, envCode);
  return emailOk && codeOk ? { ok: true } : { ok: false, reason: "mismatch" };
}
