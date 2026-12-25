import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { LANDING_BRAND, SITE_NAME, SITE_ORIGIN, SITE_X_URL } from "#web/lib/site.ts";
import { siteMetadata, siteViewport } from "#web/lib/site-metadata.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { SiteAnalytics } from "#web/components/analytics/SiteAnalytics.tsx";
import { PageCoins } from "#web/components/PageCoins.tsx";
import { keepListedCoins } from "#web/lib/listed-coins.server.ts";
import { GateAwareFetch } from "#web/components/api-gate/GateAwareFetch.tsx";
import { DisclosureMotion } from "#web/components/blast-ui/DisclosureMotion.tsx";
import { geist } from "#web/components/blast-ui/geist-font.ts";
import "@fontsource/vt323/400.css";
import "./globals.css";
// The shared sheets load here, never beside a component, so every page's own sheet comes after them (global-css-cascade.test.ts).
// library-csp.css holds the UI libraries' static styles (OA-28, ui-libraries.md): what base-ui would otherwise write inline.
// sonner's own sheet is the `<style>` it inserts when its module loads, which the CSP allows by its hash (OA-30).
import "#web/components/ui-libraries/library-csp.css";
import "#web/components/blast-ui/blast-ui.css";
import "#web/components/blast-ui/kit/kit.css";
import "#web/components/blast-ui/cursor-images.gen.css";
import "#web/components/blast-ui/cursors.css";
import "#web/components/blast-ui/coin-motion.css";

export const metadata: Metadata = siteMetadata();

export const viewport: Viewport = siteViewport();

function structuredData() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_ORIGIN}/#organization`,
        name: SITE_NAME,
        url: SITE_ORIGIN,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_ORIGIN}/icon-512.png`,
          width: 512,
          height: 512,
        },
        sameAs: [SITE_X_URL],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_ORIGIN}/#website`,
        url: SITE_ORIGIN,
        name: SITE_NAME,
        description: LANDING_BRAND.description,
        publisher: {
          "@id": `${SITE_ORIGIN}/#organization`,
        },
        inLanguage: "en",
      },
    ],
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // A request-bound CSP nonce is required for Next's framework and inline scripts.
  // The legal pages opt out with `dynamic = "force-static"` (their segment
  // layouts), under which this resolves without making them dynamic, so the
  // CDN serves them; the proxy gives them the nonce-free CSP.
  await connection();
  const [{ social }] = await Promise.all([requestLaunchFlags(), keepListedCoins()]);
  return (
    <html className={geist.variable} lang="en" data-scroll-behavior="smooth" data-social-home={social || undefined}>
      <body>
        <PageCoins>
          <GateAwareFetch />
          <DisclosureMotion />
          {children}
          <SiteAnalytics />
          <script
            type="application/ld+json"
            nonce={(await headers()).get("x-nonce") ?? undefined}
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(structuredData()).replace(
                /</g,
                "\\u003c",
              ),
            }}
          />
        </PageCoins>
      </body>
    </html>
  );
}
