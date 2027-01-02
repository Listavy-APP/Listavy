import { SESSION_COOKIE_MAX_AGE } from "@/lib/domain/session-cookies";

export { SESSION_COOKIE_MAX_AGE };

export const sessionCookieOptions = { maxAge: SESSION_COOKIE_MAX_AGE } as const;

/** Keeps any maxAge the library already set. Adds the session maxAge only when it is missing. */
export function withSessionMaxAge<T extends { maxAge?: number }>(options: T | undefined): T {
  return { ...options, maxAge: options?.maxAge ?? SESSION_COOKIE_MAX_AGE } as T;
}
