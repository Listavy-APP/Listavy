/** Consent links. Supabase passes authorization_id; it is a UUID. */
export const AUTHORIZATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function consentPath(id: string): string {
  return `/oauth/consent?authorization_id=${encodeURIComponent(id)}`;
}
