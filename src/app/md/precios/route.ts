import { connection } from "next/server";
import { es } from "@/lib/i18n/es";
import { getTradeCatalog } from "@/lib/data/trades-server";
import { listPriceGuides } from "@/lib/data/price-guides";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DIAGNOSTIC_BAND_DOP, formatRange, guideFor, type PriceGuideRow } from "@/lib/domain/price-guides";
import { renderPriceGuideMarkdown } from "@/lib/domain/markdown-pages";
import { markdownHeaders } from "@/lib/domain/markdown-response";

/** Markdown form of /precios. Same aggregates and copy as the HTML page. */
export async function GET() {
  await connection();
  const supabase = await createSupabaseServerClient();
  const catalog = await getTradeCatalog();
  let rows: PriceGuideRow[] | null = null;
  try {
    rows = await listPriceGuides(supabase);
  } catch {
    rows = null;
  }
  const diagnostic = formatRange(DIAGNOSTIC_BAND_DOP.min, DIAGNOSTIC_BAND_DOP.max, es.money.dop);
  const body = renderPriceGuideMarkdown({
    title: es.priceGuide.title,
    intro: es.priceGuide.intro,
    diagnosticLine: `${es.priceGuide.diagnosticTitle}: ${diagnostic}`,
    diagnosticNote: es.priceGuide.diagnosticNote,
    sections: catalog.map((item) => {
      if (rows === null) return { title: item.proLabel, lines: [es.priceGuide.loadError] };
      const guide = guideFor(rows, item.key);
      return {
        title: item.proLabel,
        lines: guide
          ? [
              `**${es.priceGuide.typical}: ${formatRange(guide.low, guide.high, es.money.dop)}**`,
              es.priceGuide.basedOn(guide.sample),
              es.priceGuide.finalPrice,
            ]
          : [es.priceGuide.notEnough],
      };
    }),
  });
  return new Response(body, { headers: markdownHeaders() });
}
