import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    // Pages with a markdown form (see src/proxy.ts): caches must key on Accept.
    return [
      { source: "/", headers: [{ key: "Vary", value: "Accept" }] },
      { source: "/precios", headers: [{ key: "Vary", value: "Accept" }] },
      { source: "/servicios/:trade", headers: [{ key: "Vary", value: "Accept" }] },
    ];
  },
};

// Source maps are not uploaded: no auth token is configured. The build never depends on Sentry.
export default withSentryConfig(nextConfig, {
  org: "listavy",
  project: "listavy",
  silent: true,
  sourcemaps: { disable: true },
});
