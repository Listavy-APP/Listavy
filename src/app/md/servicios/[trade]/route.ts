import { connection } from "next/server";
import { es } from "@/lib/i18n/es";
import { DEFAULT_CITY } from "@/lib/domain/catalog";
import { getTradeCatalog } from "@/lib/data/trades-server";
import { listProCards } from "@/lib/data/pros";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { renderTradeMarkdown } from "@/lib/domain/markdown-pages";
import { markdownHeaders } from "@/lib/domain/markdown-response";
import { absoluteUrl } from "@/lib/seo/site";

/** Markdown form of /servicios/[trade]. Same copy and pro list as the HTML page. */
export async function GET(_req: Request, { params }: { params: Promise<{ trade: string }> }) {
  await connection();
  const { trade: slug } = await params;
  const catalog = await getTradeCatalog();
  const hit = catalog.find((t) => t.slug === slug);
  if (!hit) {
    return new Response("No encontrado. Not found.\n", { status: 404, headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept", "Cache-Control": "private, no-cache", "X-Robots-Tag": "noindex" } });
  }
  const supabase = await createSupabaseServerClient();
  const pros = (await listProCards(supabase, { trade: hit.key, city: DEFAULT_CITY })).filter((p) => !p.is_demo);
  const label = hit.proLabel;
  const body = renderTradeMarkdown({
    h1: `${label} en Santo Domingo`,
    intro: es.seo.serviceIntro(label),
    guarantee: { label: es.guarantee.more, href: absoluteUrl("/garantia"), text: es.guarantee.short },
    ctaLabel: es.seo.serviceCta,
    ctaHref: absoluteUrl(`/buscar?trade=${hit.key}`),
    listLabel: es.seo.serviceListLabel,
    listEmpty: es.seo.serviceListEmpty,
    pros: pros.map((p) => ({ name: p.full_name ?? label, zone: p.zone, href: absoluteUrl(`/pro/${p.id}`) })),
  });
  return new Response(body, { headers: markdownHeaders() });
}
