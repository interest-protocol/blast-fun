import type { Metadata } from "next";
import { presaleShareRevision } from "@blast/core/modules/presale/share/revision.ts";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinShareImage } from "#web/modules/launchpad-coin/share.ts";
import { COIN_CARD_VERSION } from "#web/lib/coin-link.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import type { SocialPresaleSummary } from "@blast/core/modules/social/contracts/presales.ts";

/** The coin's page path once the sale trades; its link then shows the coin's picture, not what the sale raised. */
function tradingCoinPath(sale: SocialPresaleSummary): string | null {
  return sale.phase === "trading" && sale.coin_type ? coinPagePath(sale.coin_type) : null;
}

/** What a shared address carries so X reads the preview again: the sale's figures, then the start of trading. */
function shareRevision(sale: SocialPresaleSummary): string {
  const revision = presaleShareRevision(sale);
  return tradingCoinPath(sale) ? `coin-${COIN_CARD_VERSION}-${revision}` : revision;
}

export function presaleShareUrl(presaleId: string): string {
  return new URL(`/presale/${encodeURIComponent(presaleId)}`, SITE_ORIGIN).href;
}

export function presalePreviewUrl(sale: SocialPresaleSummary): string {
  const url = new URL(presaleShareUrl(sale.presale_id));
  url.searchParams.set("share", shareRevision(sale));
  return url.href;
}

/** A post on X with the sale's `link`. Its revision makes X read the preview again once the sale changed. */
export function presaleXIntent(sale: SocialPresaleSummary, link: string): string {
  const url = new URL(link);
  url.searchParams.set("share", shareRevision(sale));
  const intent = new URL("https://x.com/intent/post");
  intent.searchParams.set("url", url.href);
  return intent.href;
}

export function presaleShareMetadata(sale: SocialPresaleSummary): Metadata {
  const title = `${sale.name} ($${sale.symbol.replace(/^\$+/, "")}) · Blast`;
  const coinPath = tradingCoinPath(sale);
  const description = sale.metadata?.tagline || (coinPath ? `Explore ${sale.name} on Blast.` : `Explore ${sale.name}'s presale on Blast.`);
  const url = presaleShareUrl(sale.presale_id);
  const image = coinPath ? coinShareImage(sale.name, coinPath) : {
    url: `${url}/share-image?v=${presaleShareRevision(sale)}`,
    alt: `${sale.name} presale on Blast`,
    width: 1200, height: 675, type: "image/png",
  };

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website", title, description, url: presalePreviewUrl(sale),
      images: [image],
    },
    twitter: {
      card: "summary_large_image", title, description, site: "@blastdotfun",
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}
