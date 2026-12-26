import { LRUCache } from "lru-cache";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { CoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { SingleFlight } from "@blast/server/modules/mission-control/card-images/single-flight.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import { coinIdentity, sectionData } from "#web/components/launchpad/coin/coin-view.ts";
import { coinShareFromPage } from "#web/components/social/bonding/coin-share.ts";
import { readSharedPresaleCoin } from "#web/lib/backend-api/presale-coin.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { readSharedCoinRoute } from "./read.ts";
import { coinShareIdentity } from "./share.ts";
import { coinShareLogo, renderCoinShareImage, type CoinUnfurl } from "./share-image.ts";
import { shareQuoteRate, type ShareRate } from "./share-rate.ts";

/**
 * `transient`: the image left out something a later read may have (a logo, a section, a figure, the quote's rate).
 * It is never shared at the edge, and the process keeps it only briefly so a burst of unfurls renders it once.
 */
type Card = Readonly<{ bytes: Buffer; transient: boolean }>;

const images = new LRUCache<string, Card>({
  maxSize: 8 * 1024 * 1024,
  sizeCalculation: (card) => card.bytes.length,
  ttl: 300_000,
});
const TRANSIENT_TTL_MS = 15_000;
const flights = new SingleFlight<Card | null>();
const NO_LOGO = { logo: null, transient: false } as const;

/**
 * A coin link's unfurl image, one render per coin per five minutes per process. Every read is the shared copy's
 * (`SHARED_RENDER_ADDRESS`): no viewer's headers, cookies or query reach it, so one picture serves everyone.
 */
export async function loadCoinShareImage(coin: CoinPageKey): Promise<Card | null> {
  const key = coin.kind === "launch-id" ? coin.launchId : coin.coinType;
  return images.get(key) ?? flights.run(key, async () => {
    // The reads wait on the backend, not on a render slot: a slow read must not turn other coins' unfurls away.
    const resolved = await readSharedCoinRoute(coin);
    const subject = resolved.kind === "presale" ? await presaleCoinSubject(resolved.presaleId) : await coinSubject(resolved);
    if (!subject) return null;
    const { identity, figures } = subject;
    const slots = processSingleton("coin-share-image.slots", () => createSemaphore(webConfig().coinShareImageConcurrency));
    const release = await slots.acquire(0);
    try {
      const [logo, quoteLogo] = await Promise.all([
        coinShareLogo(identity),
        figures.quoteType ? coinShareLogo({ coinType: figures.quoteType, iconUrl: quoteIcon(figures.quoteType) }) : NO_LOGO,
      ]);
      const transient = logo.transient || quoteLogo.transient || !figures.complete;
      const card = { bytes: await renderCoinShareImage(figures.card, { coin: logo.logo, quote: quoteLogo.logo }), transient };
      images.set(key, card, transient ? { ttl: TRANSIENT_TTL_MS } : undefined);
      return card;
    } finally {
      release();
    }
  }).promise;
}

async function coinSubject(resolved: Awaited<ReturnType<typeof readSharedCoinRoute>>) {
  const identity = coinShareIdentity(resolved);
  if (!identity) return null;
  const page = resolved.kind === "launch" && resolved.transfer.read.kind === "coin" ? resolved.transfer.read.page : null;
  return { identity, figures: coinUnfurl(page, identity, await shareQuoteRate(page ? coinIdentity(page).quoteType : null), Date.now()) };
}

/** A presale's coin has no launch page: its figures come from the coin read its own page makes. */
export async function presaleCoinSubject(presaleId: string, read = readSharedPresaleCoin) {
  const coin = await read(presaleId);
  // As `tradingCoinPath` has it: before the sale's coin moves to its pool, the sale's own picture stands for it.
  if (coin?.lifecycle !== "migrated") return null;
  return { identity: { coinType: coin.coin_type, iconUrl: coin.icon_url }, figures: presaleCoinUnfurl(coin, Date.now()) };
}

type Identity = Pick<NonNullable<ReturnType<typeof coinShareIdentity>>, "coinType" | "name" | "symbol" | "iconUrl">;

/**
 * What the image states: the coin page's own figures through the in-app share card's model, plus the holder count
 * the page reads. A coin with no launch page (a curated pool coin) states its identity only. `complete` is false
 * when a section, the quote's rate, the market cap or the holder count is missing, so the picture is not shared.
 */
export function coinUnfurl(page: CoinPage | null, identity: Identity, rate: ShareRate, asOf: number) {
  const { coinType, name, symbol } = identity;
  const base: CoinUnfurl = { coinType, name, symbol, quote: null, cap: null, holders: null, stage: null, progress: null, asOf };
  if (!page) return { card: base, quoteType: null, complete: true };
  const { quoteType, quoteSymbol } = coinIdentity(page);
  const model = coinShareFromPage(page, identity, rate.rate);
  const sections = [page.curve, page.coin, ...(page.source.kind === "venue" && page.venue ? [page.venue] : [])];
  const card: CoinUnfurl = {
    ...base,
    // The same symbol the cap's unit uses when there is no dollar rate.
    quote: quoteType ? { symbol: quoteSymbol, glyph: coinBrand(quoteType)?.shape === "glyph" } : null,
    cap: model?.cap ?? null,
    holders: sectionData(page.coin)?.stats.holders ?? null,
    stage: model?.stage ?? null,
    progress: model?.progress ?? null,
  };
  const read = rate.known && sections.every((section) => section.state !== "unavailable");
  // A launch page always has both figures once its reads answer; a gap (indexer lag at graduation) is not stored.
  return { card, quoteType, complete: read && (model === null || (card.cap !== null && card.holders !== null)) };
}

/** The picture of a coin whose presale ended in a pool: the same facts, "Graduated" like any coin that left its curve. */
export function presaleCoinUnfurl(coin: HomeCoin, asOf: number) {
  const { coin_type: coinType, name, symbol, quote, holders } = coin;
  const capUsd = coin.mobile_market?.market_cap_usd;
  const card: CoinUnfurl = {
    coinType, name, symbol,
    quote: { symbol: quote.symbol, glyph: coinBrand(quote.type)?.shape === "glyph" },
    cap: capUsd ? readableUsd(capUsd) : null,
    holders, stage: "graduated", progress: null, asOf,
  };
  return { card, quoteType: quote.type, complete: card.cap !== null && holders !== null };
}

/** The quote coin's icon: the app's own mark (SUI, USDC), else the curated logo every core coin carries (ONE). */
function quoteIcon(quoteType: string) {
  return coinBrand(quoteType)?.src ?? coreCoin(quoteType)?.logoUrl ?? null;
}
