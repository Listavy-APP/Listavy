/**
 * Markdown renderers for public pages (Accept: text/markdown). Pure: callers pass data the HTML page also uses.
 */

export type MdLink = { label: string; href: string };

export function mdLinkLine(link: MdLink): string {
  return `[${link.label}](${link.href})`;
}

export function mdBullets(items: readonly string[]): string {
  return items.map((i) => `- ${i}`).join("\n");
}

export type HomeMdInput = {
  title: string;
  trust: string[];
  servicesTitle: string;
  services: { name: string; href: string; price?: string }[];
  howTitle: string;
  timeline: readonly { who: string; text: string }[];
  timelineLabels: { tu: string; listavy: string };
  whyTitle: string;
  why: { lead: string; text: string }[];
  links: MdLink[];
};

export function renderHomeMarkdown(d: HomeMdInput): string {
  const services = d.services.map((s) => `- [${s.name}](${s.href})${s.price ? ` · ${s.price}` : ""}`).join("\n");
  const steps = d.timeline
    .map((t) => `- **${t.who === "tu" ? d.timelineLabels.tu : d.timelineLabels.listavy}:** ${t.text}`)
    .join("\n");
  const why = d.why.map((w) => `- **${w.lead}:** ${w.text}`).join("\n");
  return [
    `# ${d.title}`,
    mdBullets(d.trust),
    `## ${d.servicesTitle}`,
    services,
    `## ${d.howTitle}`,
    steps,
    `## ${d.whyTitle}`,
    why,
    d.links.map(mdLinkLine).join("\n"),
  ].join("\n\n") + "\n";
}

export type TradeMdInput = {
  h1: string;
  intro: string;
  guarantee: MdLink & { text: string };
  ctaLabel: string;
  ctaHref: string;
  listLabel: string;
  listEmpty: string;
  pros: { name: string; zone: string; href: string }[];
};

export function renderTradeMarkdown(d: TradeMdInput): string {
  const pros = d.pros.length === 0 ? d.listEmpty : d.pros.map((p) => `- [${p.name}](${p.href}) · ${p.zone}`).join("\n");
  return [
    `# ${d.h1}`,
    d.intro,
    `${d.guarantee.text} ${mdLinkLine(d.guarantee)}`,
    mdLinkLine({ label: d.ctaLabel, href: d.ctaHref }),
    `## ${d.listLabel}`,
    pros,
  ].join("\n\n") + "\n";
}

export type PriceMdInput = {
  title: string;
  intro: string;
  diagnosticLine: string;
  diagnosticNote: string;
  sections: { title: string; lines: string[] }[];
};

export function renderPriceGuideMarkdown(d: PriceMdInput): string {
  const sections = d.sections.map((s) => [`## ${s.title}`, ...s.lines].join("\n\n"));
  return [`# ${d.title}`, d.intro, `**${d.diagnosticLine}**`, d.diagnosticNote, ...sections].join("\n\n") + "\n";
}
