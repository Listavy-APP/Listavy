import type { MetadataRoute } from "next";
import { absoluteUrl, productionRobotRules } from "@/lib/seo/site";

/** Preview and other non-production deployments disallow everything. Production lists the private areas. */
export default function robots(): MetadataRoute.Robots {
  const env = process.env.VERCEL_ENV;
  if (env && env !== "production") {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: productionRobotRules(),
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
