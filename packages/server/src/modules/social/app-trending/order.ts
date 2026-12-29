import { z } from "zod";

import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { appPerpMarketIdSchema, type AppPerpMarket } from "@blast/core/modules/social/contracts/app-perps.ts";

/** With fewer people an item is quiet, and its place says nothing about it. */
export const BUSY_PEOPLE = 5;

/** The first of the quiet coins, in this order. */
export const FIRST_COINS = [
  { symbol: "SUI", coin_type: "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI" },
  { symbol: "BTC", coin_type: "0xaafb102dd0902f5055cadecd687fb5b71ca82ef0e0285d90afde828ec58ca96b::btc::BTC" },
  { symbol: "ETH", coin_type: "0xd0e89b2af5e4910726fbcd8b8dd37bb79b29e5f83f7491bca830e94f7f226d29::eth::ETH" },
  { symbol: "WAL", coin_type: "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL" },
  { symbol: "DEEP", coin_type: "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP" },
] as const;

const FIRST_TYPES: ReadonlySet<string> = new Set(FIRST_COINS.map(({ coin_type: type }) => type));

/** Far more than all coins and perps that an order has. */
export const MOST_PLACES = 300;

/** One item's name in a stored list. The figures are read again for every page. */
export const placeSchema = z.union([
  z.object({ perp: appPerpMarketIdSchema }),
  z.object({ launch: z.string().regex(SUI_OBJECT_ID_PATTERN), coin: z.string().regex(COIN_TYPE), /** Blast's own list has it too. */ listed: z.literal(true).optional() }),
  z.object({ large: z.string().regex(COIN_TYPE) }),
]);
export type Place = Readonly<z.infer<typeof placeSchema>>;

/** What the order needs of a launchpad's coin. The list gives them by their dollars, the most first. */
export const rankedCoinsSchema = z.object({
  coins: z.array(z.object({
    launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN), coin_type: z.string().regex(COIN_TYPE),
    windows: z.object({ "24h": z.object({ traders: z.number().int().nonnegative(), volume_usd: z.string().nullable() }) }),
  })),
});
export type RankedCoin = Readonly<z.infer<typeof rankedCoinsSchema>["coins"][number]>;

/** One of each in turns until one of them runs out, and then the rest of the other. */
function turns<Item>(first: readonly Item[], second: readonly Item[]): Item[] {
  return Array.from({ length: Math.max(first.length, second.length) }, (_, place) => [first[place], second[place]]).flat().filter((item) => item !== undefined);
}

/**
 * What enough people traded comes first, the most people first and then the most money. Then the quiet ones, a perp and a
 * coin in turns: the first large ones, then what somebody traded, then the rest of Blast's own list. Nobody counts the
 * people of a perp yet, and its volume holds the leverage, so that never competes with a coin's people: it only orders
 * the perps among themselves.
 */
export function trendingOrder(coins: readonly RankedCoin[], perps: readonly AppPerpMarket[], listed: readonly string[]): Place[] {
  const traded = [...new Map(coins.map((coin) => [coin.launch_id, coin])).values()].filter(({ windows }) => windows["24h"].traders > 0);
  const [people, dollars] = [({ windows }: RankedCoin) => windows["24h"].traders, ({ windows }: RankedCoin) => Number(windows["24h"].volume_usd ?? 0)];
  const busy = traded.filter((coin) => people(coin) >= BUSY_PEOPLE).sort((a, b) => people(b) - people(a) || dollars(b) - dollars(a));
  const quiet = traded.filter((coin) => people(coin) < BUSY_PEOPLE);
  const volume = ({ volume_24h_usd: usd }: AppPerpMarket) => (usd === null ? -1 : Number(usd));
  const both = new Set(listed);
  const placeOf = ({ launch_id: launch, coin_type: coin }: RankedCoin): Place => ({ launch, coin, ...(both.has(coin) ? { listed: true } : {}) });
  // A launchpad's coin that Blast lists too has its place already.
  const own = new Set(traded.map(({ coin_type: type }) => type));
  const large = listed.filter((type) => !own.has(type));
  const placesOf = (isFirst: boolean) => large.filter((type) => FIRST_TYPES.has(type) === isFirst).map((type): Place => ({ large: type }));
  return [
    ...busy.map(placeOf),
    ...turns<Place>([...new Map(perps.map((market) => [market.market_id, market])).values()].sort((a, b) => volume(b) - volume(a)).map(({ market_id: perp }) => ({ perp })), [...placesOf(true), ...quiet.map(placeOf), ...placesOf(false)]),
  ].slice(0, MOST_PLACES);
}
