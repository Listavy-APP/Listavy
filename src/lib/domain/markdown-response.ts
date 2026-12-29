/** Headers for a markdown page. Vary: Accept keeps caches from mixing it with the HTML page. */
export function markdownHeaders(opts: { link?: string } = {}): Record<string, string> {
  return {
    "Content-Type": "text/markdown; charset=utf-8",
    Vary: "Accept",
    // Never stored by shared caches: the markdown variant must not sit under the HTML URL.
    "Cache-Control": "private, no-cache",
    "X-Robots-Tag": "noindex",
    ...(opts.link ? { Link: opts.link } : {}),
  };
}
