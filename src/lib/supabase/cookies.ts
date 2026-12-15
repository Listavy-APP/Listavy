/**
 * Session cookie lifetime. 400 days is the longest max-age browsers honor.
 * Sessions never expire server-side (sessions_timebox = 0, sessions_inactivity_timeout = 0),
 * and the client refreshes the access token, so this keeps the user signed in across visits.
 */
export const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

export const sessionCookieOptions = { maxAge: SESSION_COOKIE_MAX_AGE } as const;

/** Keeps any maxAge the library already set. Adds the session maxAge only when it is missing. */
export function withSessionMaxAge<T extends { maxAge?: number }>(options: T | undefined): T {
  return { ...options, maxAge: options?.maxAge ?? SESSION_COOKIE_MAX_AGE } as T;
}
