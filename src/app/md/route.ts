import { connection } from "next/server";
import { es } from "@/lib/i18n/es";
import { getTradeCatalog } from "@/lib/data/trades-server";
import { searchNationwide } from "@/lib/data/municipalities";
import { getProCardsByIds } from "@/lib/data/pros";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isJobUnit } from "@/lib/domain/price-unit";
import { renderHomeMarkdown } from "@/lib/domain/markdown-pages";
import { absoluteUrl } from "@/lib/seo/site";
import { HOME_LINK_HEADER } from "@/lib/domain/agent-discovery";
import { markdownHeaders } from "@/lib/domain/markdown-response";

/** Markdown form of the home page (reached by rewrite when Accept asks for text/markdown). Same data and copy as "/". */
const SERVICE_LIMIT = 8;
const NATIONWIDE_LIMIT = 100;

export async function GET() {
  await connection();
  const supabase = await createSupabaseServerClient();
  const catalog = await getTradeCatalog();
  // Same price rule as the home page: lowest per-job approved price per trade, anonymous viewer.
  const nationwide = await searchNationwide(supabase, { trade: null, limit: NATIONWIDE_LIMIT });
  const ids = [...new Set(nationwide.map((r) => r.pro_id))];
  const pros = await getProCardsByIds(supabase, ids);
  const jobPros = pros.filter((p) => isJobUnit(p.price_unit));
  const minByTrade = new Map<string, number>();
  for (const p of jobPros) {
    const cur = minByTrade.get(p.trade);
    if (cur === undefined || p.price_min_dop < cur) minByTrade.set(p.trade, p.price_min_dop);
  }
  const overallMin = jobPros.length ? Math.min(...jobPros.map((p) => p.price_min_dop)) : null;

  const body = renderHomeMarkdown({
    title: es.discover.heroTitle,
    trust: [
      es.discover.trustVerified,
      ...(overallMin !== null ? [es.discover.trustPrice(overallMin)] : []),
      es.discover.trustSecure,
      es.discover.trustGuarantee,
    ],
    servicesTitle: es.discover.tilesTitle,
    services: catalog.slice(0, SERVICE_LIMIT).map((t) => {
      const min = minByTrade.get(t.key);
      return {
        name: t.label,
        href: absoluteUrl(`/buscar?trade=${t.key}`),
        price: min !== undefined ? es.discover.tileFrom(es.money.dop(min)) : undefined,
      };
    }),
    howTitle: es.discover.howTitle,
    timeline: es.discover.timeline,
    timelineLabels: { tu: es.discover.timelineTu, listavy: es.discover.timelineListavy },
    whyTitle: es.discover.whyTitle,
    why: [
      { lead: es.discover.whyVerifiedLead, text: es.discover.whyVerified },
      { lead: es.discover.whyPayLead, text: es.discover.whyPay },
      { lead: es.discover.whyPriceLead, text: es.discover.whyPrice },
      { lead: es.discover.whySupportLead, text: es.discover.whySupport },
    ],
    links: [
      { label: es.discover.footerPrices, href: absoluteUrl("/precios") },
      { label: es.discover.footerGuarantee, href: absoluteUrl("/garantia") },
      { label: es.discover.footerHelp, href: absoluteUrl("/ayuda") },
    ],
  });
  return new Response(body, { headers: markdownHeaders({ link: HOME_LINK_HEADER }) });
}
