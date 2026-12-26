/**
 * Deep-link intake for the iOS shell. Pure logic: no Capacitor imports.
 * An incoming listavy.com URL becomes the in-app path to load. Anything else is refused.
 */
const APP_HOSTS = new Set(["listavy.com", "www.listavy.com"]);

export function deepLinkTarget(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!APP_HOSTS.has(url.hostname)) return null;
  if (url.username || url.password) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
