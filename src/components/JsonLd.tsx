import { jsonLdScript } from "@/lib/seo/metadata";

/** Structured data in the server-rendered HTML. Server component only: no client JavaScript. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }} />;
}
