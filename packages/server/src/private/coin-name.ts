import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { COIN_NAME_READ_PATH, coinNameSchema, type CoinNameAnswer, type CoinNameRead } from "@blast/core/modules/social/contracts/coin-names.ts";
import { promotionCoinKeySchema } from "@blast/core/modules/social/contracts/promotions.ts";
import { coinNamesRead, runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { readLiveCoinName } from "@blast/server/modules/social/coin-names/orders.ts";
import { coinNamesAt, readSalePrice, type SalePrice } from "@blast/server/modules/social/sale-prices/prices.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { SOCIAL_PUBLIC_CACHE_CONTROL } from "@blast/server/modules/social/route-kit/route.ts";
import type { PrivateHandlers } from "./handler.ts";

/** A name changes hands at most once a year, but the shared cache keeps nothing longer than ten seconds. */
const NAME_SHARE_MS = 10_000;
/** A name's own link: short, so a name checked as free just before it is bought opens the coin right after. */
const LINK_SHARE_MS = 2_000;

type Share = ReturnType<typeof publicReadCache>;
type LoadPrice = typeof loadPrice;
type Key = Readonly<{ name: string } | { coinKey: string }>;

/** `:key` is a coin key (a launch id or a coin type) or a name. */
export function coinNameKey(raw: string): Key | null {
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (promotionCoinKeySchema.safeParse(value).success) return { coinKey: value };
  const lower = value.toLowerCase();
  return coinNameSchema.safeParse(lower).success && !lower.startsWith("0x") ? { name: lower } : null;
}

/**
 * What a name costs today, or null while names are closed (or this process
 * cannot read its settings or the price: a name's link still has to open).
 */
async function saleNow(share: Share, load: LoadPrice): Promise<CoinNameRead["sale"]> {
  try {
    const open = runtimeConfig().coinNames;
    if (open === null) return null;
    // One read serves every coin and name, so the database sees one per window for the whole fleet.
    // Not `v1`: a server from before names cost SUI keeps its USDC price there.
    const { price } = await share("sale-price:coin_name:v2", load, NAME_SHARE_MS);
    const settings = coinNamesAt(open, price);
    return settings && { price_mist: settings.priceMist.toString(), price_version: settings.priceVersion, days: settings.days };
  } catch {
    return null;
  }
}

async function loadPrice(): Promise<Readonly<{ price: SalePrice | null }>> {
  const reader = autocommitReader(databaseFor("social"), "launchpad-sale-prices", { label: "launchpad.coin_name_price" });
  return { price: await readSalePrice(reader, "coin_name") };
}

async function loadCoinName(key: Key): Promise<Pick<CoinNameRead, "name">> {
  const reader = autocommitReader(databaseFor("social"), "launchpad-coin-names", { label: "launchpad.coin_name" });
  const live = await readLiveCoinName(reader, key, new Date());
  return { name: live ? { name: live.name, coin_key: live.coinKey, ends_at_ms: live.endsAtMs } : null };
}

/** The handler's read. Tests replace the shared cache or the database, never the lifetime between them. */
export async function sharedCoinName(key: Key, share?: Share, load = loadCoinName, price: LoadPrice = loadPrice): Promise<CoinNameAnswer> {
  if (!coinNamesRead()) return { offer: null, name: null };
  const cache = share ?? publicReadCache("market");
  // A name's own link needs no price. A page from before names cost SUI reads
  // this answer exactly, so with a field it does not know the link would not open.
  if ("name" in key) {
    const { name } = await cache(`coin-name:n:${key.name}`, () => load(key), LINK_SHARE_MS);
    return { offer: null, name };
  }
  const [{ name }, sale] = await Promise.all([
    cache(`coin-name:c:${key.coinKey}`, () => load(key), NAME_SHARE_MS),
    saleNow(cache, price),
  ]);
  return { sale, offer: null, name };
}

/**
 * Public: which coin a name points at, or the name that stands for a coin. It never reads
 * the caller, so a 200 is shared at the edge like any public social read.
 * A `/coin/<name>` link costs one cached read while rendering; a coin page
 * reads its own name once from the browser, shared at the edge.
 */
export function coinNameReadHandler(read: (key: Key) => Promise<CoinNameAnswer> = (key) => sharedCoinName(key)) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "private, no-store" };
    const key = coinNameKey(routeSegments(COIN_NAME_READ_PATH, new URL(request.url).pathname)?.key ?? "");
    if (!key) return Response.json({ error: { code: "invalid_coin_name" } }, { status: 400, headers });
    try {
      return Response.json(await read(key), { headers: { "Cache-Control": SOCIAL_PUBLIC_CACHE_CONTROL } });
    } catch {
      return Response.json({ error: { code: "coin_name_unavailable" } }, { status: 503, headers });
    }
  };
}

export const COIN_NAME_HANDLERS = {
  "launchpad.coin-name.read": coinNameReadHandler(),
} satisfies PrivateHandlers;
