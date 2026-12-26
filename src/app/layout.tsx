import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Suspense, type ReactNode } from "react";
import { Analytics } from "@/components/Analytics";
import { AppHeader } from "@/components/AppHeader";
import { CaptureReferral } from "@/components/CaptureReferral";
import { BottomNav } from "@/components/BottomNav";
import { LandingFooter } from "@/components/home/LandingFooter";
import { LegalFooter } from "@/components/LegalFooter";
import { Loader } from "@/components/Loader";
import { RegisterServiceWorker } from "@/components/RegisterServiceWorker";
import { JsonLd } from "@/components/JsonLd";
import { es } from "@/lib/i18n/es";
import { organizationLd, websiteLd } from "@/lib/seo/site-jsonld";
import { SITE_URL } from "@/lib/seo/site";
import "./globals.css";

// Self-hosted Manrope (SIL OFL, see src/fonts/OFL-Manrope.txt). Latin subset covers Spanish.
const manrope = localFont({
  src: "../fonts/Manrope-latin-variable.woff2",
  weight: "200 800",
  variable: "--font-manrope",
  display: "swap",
});

const nonProduction = Boolean(process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: es.brand, template: `%s · ${es.brand}` },
  description: es.home.subtitle,
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: es.brand, statusBarStyle: "default" },
  openGraph: { siteName: "Listavy", locale: "es_DO", type: "website" },
  twitter: { card: "summary_large_image" },
  // Search Console verification (rendered as meta tags in the site head).
  verification: {
    google: ["gEbAb9dFLRcrV6ZyIiFnJsvlD4BCwnXeW90rrzLua28", "gEbAb9dFr9lJm8YpP8b5b3X9iUfHkS3bV0c0aXqV7jA"],
    other: { "msvalidate.01": "3B5D459CB4C669E937B9F3CE28A8EB03" },
  },
  // Preview and other non-production deployments are never indexed.
  robots: nonProduction ? { index: false, follow: false } : undefined,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0B132B",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-DO" className={manrope.variable}>
      <body>
        <a className="skip-link" href="#contenido">{es.common.skipToContent}</a>
        <JsonLd data={organizationLd()} />
        <JsonLd data={websiteLd()} />
        <Analytics />
        <CaptureReferral />
        <RegisterServiceWorker />
        <div className="page">
          <AppHeader />
          <main id="contenido" tabIndex={-1}>
            <Loader />
            {children}
          </main>
          <LegalFooter />
          <Suspense fallback={null}>
            <LandingFooter />
          </Suspense>
        </div>
        <BottomNav />
      </body>
    </html>
  );
}
