import { buildRobotsTxt } from "@/lib/domain/agent-discovery";
import { AI_CRAWLERS, PRIVATE_PATHS, absoluteUrl } from "@/lib/seo/site";

/** robots.txt with Content-Signal. Preview and other non-production deployments disallow everything. */
export function GET() {
  const env = process.env.VERCEL_ENV;
  const body = buildRobotsTxt({
    production: !env || env === "production",
    aiCrawlers: AI_CRAWLERS,
    disallow: PRIVATE_PATHS,
    sitemap: absoluteUrl("/sitemap.xml"),
  });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
