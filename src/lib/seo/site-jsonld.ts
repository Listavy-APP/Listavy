import { absoluteUrl, SITE_URL } from "./site.ts";

/**
 * Site-wide and catalog JSON-LD. Only facts the live site states: brand, operator, support email,
 * logo, Spanish, and trade names. No ratings, reviews, prices or availability.
 */

export const SUPPORT_EMAIL = "hola@listavy.com";

export function organizationLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Listavy",
    legalName: "Espiga Capital LLC",
    url: SITE_URL,
    logo: absoluteUrl("/brand/listavy-lockup-horizontal.png"),
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: SUPPORT_EMAIL,
      availableLanguage: "Spanish",
    },
  };
}

export function websiteLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Listavy",
    url: SITE_URL,
    inLanguage: "es",
  };
}

/** The trades a page lists, as Service items. Each links to the same search the page's own tile uses. */
export function serviceListLd(trades: { key: string; label: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: trades.map((t, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: {
        "@type": "Service",
        name: t.label,
        serviceType: t.label,
        provider: { "@type": "Organization", name: "Listavy", url: SITE_URL },
        url: absoluteUrl(`/buscar?trade=${encodeURIComponent(t.key)}`),
      },
    })),
  };
}
