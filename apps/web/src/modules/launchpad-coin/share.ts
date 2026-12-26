import type { Metadata } from "next";
import { launchCoinType } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinTypeName } from "@blast/core/modules/social/contracts/financial-wire.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { SITE_NAME, SITE_ORIGIN } from "#web/lib/site.ts";
import type { readCoinRoute } from "./read.ts";
import { coinTabTitle } from "./tab-title.ts";

export const COIN_SHARE_WIDTH = 1200;
export const COIN_SHARE_HEIGHT = 630;

export function coinShareIdentity(resolved: Awaited<ReturnType<typeof readCoinRoute>>) {
  if (resolved.kind === "generic") {
    const { coinType, name, symbol, iconUrl } = resolved;
    return { coinType, name, symbol, iconUrl: iconUrl ?? coreCoin(coinType)?.logoUrl ?? null, canonical: coinPagePath(coinType) };
  }
  if (resolved.kind !== "launch") return null;
  const { read, details } = resolved.transfer;
  if (read.kind !== "coin" || !read.page.confirmed) return null;

  const { curve } = read.page;
  const metadata = curve.state === "available" || curve.state === "stale" ? curve.data.launch.metadata : null;
  const coinType = launchCoinType(read.page);
  const symbol = metadata?.symbol?.trim() || (coinType ? coinTypeName(coinType, 64) : "COIN");
  return {
    coinType,
    name: metadata?.name?.trim() || symbol,
    symbol,
    iconUrl: metadata?.iconUrl || details?.iconUrl || null,
    canonical: coinPagePath(coinType ?? resolved.launchId),
  };
}

/** A coin's link picture. A new design needs a new `v`: X and Telegram keep the picture they read under an address. */
export function coinShareImage(name: string, coinPath: string) {
  return {
    url: `${new URL(coinPath, SITE_ORIGIN).href}/share-image?v=3`,
    alt: `${name} on Blast`,
    width: COIN_SHARE_WIDTH,
    height: COIN_SHARE_HEIGHT,
    type: "image/png",
  };
}

export function coinShareMetadata(coin: { coinType: string | null; name: string; symbol: string; canonical: string }): Metadata {
  const { canonical } = coin;
  const title = `${coin.name} (${coin.symbol})`;
  const description = `Explore ${coin.name} on Blast.`;
  const pageUrl = new URL(canonical, SITE_ORIGIN).href;
  const image = coinShareImage(coin.name, canonical);
  return {
    // The tab names the ticker (`QSUI | Blast`); the coin page adds the live market cap.
    title: { absolute: coinTabTitle(coin.symbol) },
    description,
    alternates: { canonical },
    openGraph: { type: "website", title, description, url: pageUrl, siteName: SITE_NAME, images: [image] },
    twitter: { title, description, site: "@blastdotfun", card: "summary_large_image", images: [image] },
  };
}
