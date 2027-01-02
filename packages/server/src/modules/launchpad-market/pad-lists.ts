import { addExact, exactAtoms, exactDecimal, exactText, fixedExact, multiplyExact, shiftExact, unitsAt, type Exact } from "@blast/core/lib/exact-amount.ts";
import { CursorError } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PadCard, PadQuoteRate, SavedPadCoins, SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { fdvOf } from "@blast/core/modules/social/prices/valuation.ts";

import { homeOrder, rankInputs, type Rankable } from "../social/home/rank.ts";
import { trendingRows } from "../social/home/trending-pages.ts";

/**
 * Every list of every launchpad's coins, worked out from saved coins: what blast-infra's `/v1/pads/coins` answers, with
 * its filters, orders, pages and figures, and two orders of the website that it doesn't have. Nothing here reads a
 * database or a clock. Nothing serves it yet.
 */

/** `movers` and `holders` go by the website's rules for its 24-hour Movers and its Most holders. */
export type PadListSort = "new" | "volume" | "active" | "graduation" | "movers" | "holders";
export type PadListQuery = Readonly<{
  pad: string | null;
  status: PadCard["status"] | null;
  /** The launchpads whose coins count before they graduate. Blast's always do. */
  ungraduated: ReadonlySet<string> | null;
  coinTypes: ReadonlySet<string> | null;
  search: string | null;
  sort: PadListSort;
  limit: number;
  offset: number;
  after: Place | null;
  line: boolean;
}>;

const DAY_MS = 86_400_000;
export const LINE_SLOT_MS = 45 * 60_000;
export const LINE_SLOTS = DAY_MS / LINE_SLOT_MS + 1;
const WHOLE = 10n ** 18n;

type Key = bigint | number | null;
/** Where a coin stands in a list. The best `fit` is 0. */
type Place = Readonly<{ fit: number; key: Key; launchedMs: number; launchId: string }>;
const placeText = ({ fit, key, launchedMs, launchId }: Place) => `${fit}-${key ?? ""}-${launchedMs}-${launchId}`;
function readPlace(text: string): Place {
  const [fit, key, launchedMs, launchId] = text.split("-") as [string, string, string, string];
  const place = { fit: Number(fit), key: key === "" ? null : BigInt(key), launchedMs: Number(launchedMs), launchId };
  if (placeText(place) !== text || (place.key ?? 0n) > WHOLE) throw new CursorError("cursor is invalid");
  return place;
}

/** What `/pads/coins` is asked for, in the words of its query. It throws where `padCoinsPath` does. */
export function padListQuery(values: ReadonlyMap<string, string>): PadListQuery {
  padCoinsPath(values);
  const [type, types, cursor] = [values.get("coin_type"), values.get("coin_types"), values.get("cursor")];
  const coinTypes = type ? new Set([type]) : types ? new Set(types.split(",")) : null;
  return {
    pad: values.get("pad") ?? null,
    status: (values.get("status") ?? null) as PadListQuery["status"],
    // Coins asked for by their types are found, whichever launchpads they are of.
    ungraduated: values.has("ungraduated") && !coinTypes ? new Set(values.get("ungraduated")!.split(",")) : null,
    coinTypes,
    search: values.get("q")?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") || null,
    sort: (values.get("sort") ?? "new") as PadListSort,
    // Whoever names the coins gets all of them on one page.
    limit: Number(values.get("limit") ?? (types ? 100 : 25)),
    offset: Number(values.get("offset") ?? 0),
    after: cursor === undefined ? null : readPlace(cursor),
    line: values.has("line"),
  };
}

/** PostgreSQL's `lower`: each letter by itself, where JavaScript looks at a sigma's neighbours and makes two of `İ`. */
const lower = (text: string) => text.replaceAll("İ", "i").replace(/\P{ASCII}|[A-Z]/gu, (letter) => letter.toLowerCase());
const plain = (text: string | null) => text === null ? null : lower(text.normalize("NFKC"));

/** What a list sends of a card as it is. */
const SENT = [
  "launch_id", "pad", "coin_type", "name", "symbol", "icon_url", "decimals", "creator", "status", "launched_ms", "opens_ms", "graduated_ms", "raised", "target",
  "supply", "price", "last_trade_ms", "holders", "top10_bps", "dev", "pools", "special", "price_usd_start",
] as const satisfies readonly (keyof PadCard)[];

/** What a coin's place by graduation comes from. */
export type PlacedCard = Pick<PadCard, "launch_id" | "coin_type" | "name" | "symbol" | "launched_ms" | "graduated_ms" | "raised" | "target">;
type Placed = Readonly<{ card: PlacedCard }>;
type Coin = Readonly<{ card: PadCard; nowMs: number; rate: PadQuoteRate | undefined }>;

const times = (...values: readonly (Exact | null)[]): Exact | null => values.reduce((product, value) => product && value && multiplyExact(product, value));
/** A quote's dollars for one atom of it, or for the coin's price in atoms with `of` decimals. */
function perAtom(usd: string | null | undefined, quoteDecimals: string | null, of: string | null = "0"): Exact | null {
  const value = exactDecimal(usd);
  return value && quoteDecimals !== null && of !== null ? shiftExact(value, Number(quoteDecimals) - Number(of)) : null;
}
const cents = (value: Exact | null) => value && fixedExact(value, 2);
const priceText = (value: Exact | null) => value && exactText({ n: unitsAt(value, 36, "floor"), scale: 36 });
const priceUsd = ({ card, rate }: Coin) => priceText(times(exactDecimal(card.price), perAtom(rate?.usd, card.quote.decimals, card.decimals)));
const priceUsdDayAgo = ({ card, rate }: Coin) => priceText(times(exactDecimal(card.price_day_ago), perAtom(rate?.usd_day_ago, card.quote.decimals, card.decimals)));

function progressBps({ status, raised, target }: PadCard): number | null {
  if (status !== "bonding" || raised === null || target === null || target === "0" || raised.startsWith("-")) return null;
  const bps = BigInt(raised) * 10_000n / BigInt(target);
  return bps > 10_000n ? 10_000 : Number(bps);
}

function dayLine({ card, nowMs }: Coin): (string | null)[] {
  const first = Math.floor(nowMs / LINE_SLOT_MS) - LINE_SLOTS + 1;
  const line = Array<string | null>(LINE_SLOTS).fill(null);
  for (const [at, price] of card.closes) {
    const slot = Math.floor(at / LINE_SLOT_MS) - first;
    if (slot >= 0 && slot < LINE_SLOTS) line[slot] = price;
  }
  return line;
}

/** A coin as `/v1/pads/coins` sends it. Rounding is half away from zero, and a price is cut off after 36 places. */
function figures(coin: Coin) {
  const { card, rate } = coin;
  const [price, usd] = [exactDecimal(card.price), perAtom(rate?.usd, card.quote.decimals)];
  const windowOf = (span: PadCard["windows"]["24h"]) => ({ ...span, volume_usd: cents(times(exactAtoms(span.volume, 0), usd)) });
  const held = exactAtoms(card.liquidity.quote, 0);
  // A curve's own coins are still to be sold.
  const coins = card.status === "bonding" ? null : times(exactAtoms(card.liquidity.coin, 0), price);
  return {
    ...Object.fromEntries(SENT.map((name) => [name, card[name]])) as Pick<PadCard, (typeof SENT)[number]>,
    quote: { ...card.quote, usd_price: rate?.usd ?? null },
    price_usd: priceUsd(coin),
    price_usd_day_ago: priceUsdDayAgo(coin),
    // The coin's decimals cancel out, but a coin whose decimals aren't known has no dollars.
    market_cap_usd: card.decimals === null ? null : cents(times(price, usd, exactAtoms(card.valued_supply, 0))),
    windows: { "5m": windowOf(card.windows["5m"]), "1h": windowOf(card.windows["1h"]), "24h": windowOf(card.windows["24h"]) },
    liquidity: { ...card.liquidity, usd: cents(times(held && (coins ? addExact(held, coins) : held), usd)) },
    progress_bps: progressBps(card),
  };
}

/** What a coin has of its target in parts of 10^18, rounded down. */
function partRaised({ card: { graduated_ms: graduatedMs, raised, target } }: Placed): bigint | null {
  if (graduatedMs !== null || target === null || target === "0") return null;
  const atoms = BigInt(raised ?? 0);
  const part = (atoms > 0n ? atoms : 0n) * WHOLE / BigInt(target);
  return part < WHOLE ? part : WHOLE;
}

/** What a coin's 24 hours were worth, uncut, in parts of 10^60. That is enough: a quote has 18 decimals at most, and blast-infra keeps fewer than 40 places of its dollars. */
function dayDollars({ card, rate }: Coin): bigint | null {
  const { volume, buys, sells } = card.windows["24h"];
  const value = buys + sells === 0 ? null : times(exactAtoms(volume, 0), perAtom(rate?.usd, card.quote.decimals));
  return value && unitsAt(value, 60, "floor");
}

/** The larger first, and a coin without one last. */
const mostFirst = (a: Key, b: Key) => a === b ? 0 : a === null ? 1 : b === null || a > b ? -1 : 1;
const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const placeOf = ({ coin: { card }, key }: Readonly<{ coin: Placed; key: Key }>, fit: number): Place => ({ fit, key, launchedMs: card.launched_ms, launchId: card.launch_id });
const isAfter = (place: Place, before: Place) => (place.fit - before.fit || mostFirst(place.key, before.key) || before.launchedMs - place.launchedMs || text(place.launchId, before.launchId)) > 0;

/** Whether a list's filters let a coin in. Its search is apart, because it also orders. */
function belongs({ pad, graduated_ms: graduatedMs, coin_type: type }: PadCard, query: PadListQuery): boolean {
  const graduated = graduatedMs !== null;
  const counts = graduated || pad === "blast" || (query.ungraduated?.has(pad) ?? true);
  return counts && (query.pad ?? pad) === pad && (query.status === null || graduated === (query.status === "graduated")) && (query.coinTypes?.has(type) ?? true);
}

/** `graduated` is `new` among graduated coins only. */
type Order = PadListSort | "graduated";
type Ranked = Readonly<{ coin: Coin; key: Key }>;

export type PadListPage = Readonly<{
  coins: readonly Figures[]; next_offset: number | null; next_cursor: string | null;
}> & Pick<SavedPads, "pads_checkpoint" | "pads_timestamp_ms" | "provenance">;
export type PadLists = ReturnType<typeof createPadLists>;

/** blast-infra's orders. The newest launch comes first among equals. */
const KEYS: Readonly<Record<Exclude<Order, "movers" | "holders">, (coin: Coin) => Key>> = {
  new: ({ card }) => card.launched_ms,
  graduated: ({ card }) => card.graduated_ms,
  // A presale's coin goes by the day that its figures show. blast-infra ranks it by the day up to the other launchpads' time.
  volume: dayDollars,
  active: ({ card }) => card.last_trade_ms,
  graduation: partRaised,
};
/** What the website orders a coin by. */
function rankable(coin: Coin): Rankable & Readonly<{ coin: Coin }> {
  const { card, nowMs } = coin;
  const { buys, sells, traders } = card.windows["24h"];
  const shown = figures(coin);
  // A trade from before the day doesn't count, not even between equals.
  const latestMs = buys + sells === 0 ? null : card.last_trade_ms;
  const fdv = card.decimals === null ? null : fdvOf(shown.price_usd, card.supply, Number(card.decimals));
  return {
    coin, coinType: card.coin_type, score: 0, latestMs, launchedMs: card.launched_ms, holders: card.holders,
    fdvUsd: fdv === null ? null : Number(fdv),
    inputs: rankInputs({ window: "24h", participants: traders, events: buys + sells, latest_ms: latestMs, to_ms: nowMs, volume_usd: shown.windows["24h"].volume_usd }),
  };
}
function ranked(coins: readonly Coin[], order: Order): readonly Ranked[] {
  if (order === "movers") return trendingRows(coins.map(rankable), ({ coin }) => changeBps(priceUsd(coin), priceUsdDayAgo(coin))).map(({ coin }) => ({ coin, key: null }));
  if (order === "holders") return coins.map(rankable).sort(homeOrder("held")).map(({ coin }) => ({ coin, key: null }));
  return coins.map((coin) => ({ coin, key: KEYS[order](coin) }))
    .sort((a, b) => mostFirst(a.key, b.key) || b.coin.card.launched_ms - a.coin.card.launched_ms || text(a.coin.card.launch_id, b.coin.card.launch_id));
}

type Figures = Readonly<ReturnType<typeof figures> & { price_usd_line?: readonly (string | null)[]; past_line?: unknown }>;

/** Makes the value of each name when it is first asked for. */
const once = <Name, Value>(make: (name: Name) => Value) => {
  const made = new Map<Name, Value>();
  return (name: Name): Value => {
    if (!made.has(name)) made.set(name, make(name));
    return made.get(name)!;
  };
};

type Names = ReturnType<typeof namesOf>;
const namesOf = ({ card }: Placed) => ({ name: plain(card.name), symbol: plain(card.symbol), type: lower(card.coin_type) });
/** How well a coin fits a search: its symbol, the start of its symbol, anything else, or null for not at all. */
function searcher<Item extends Placed>(search: string, names: (coin: Item) => Names): (coin: Item) => number | null {
  const [words, whole] = [plain(search)!, lower(search)];
  const address = /^0x[0-9a-f]{64}$/.test(whole) ? `${whole}::` : null;
  return (coin) => {
    const { name, symbol, type } = names(coin);
    const found = name?.includes(words) || symbol?.includes(words) || type === whole || coin.card.launch_id === whole || (address !== null && type.startsWith(address));
    if (!found) return null;
    return symbol === words ? 0 : symbol?.startsWith(words) ? 1 : 2;
  };
}

/** The cursor of what comes after a coin by graduation, or null when the search doesn't find the coin. */
export function graduationCursor(card: PlacedCard, search: string | null): string | null {
  const fit = search === null ? 0 : searcher(search, namesOf)({ card });
  return fit === null ? null : placeText(placeOf({ coin: { card }, key: partRaised({ card }) }, fit));
}

/** A list's coins as far as `most`: by how well they fit, and as `order` has them among equals. */
function found(order: readonly Ranked[], query: PadListQuery, fitOf: (coin: Coin) => number | null, most: number): readonly Readonly<{ coin: Coin; place: Place }>[] {
  const fits: Readonly<{ coin: Coin; place: Place }>[][] = [[], [], []];
  for (const each of order) {
    const fit = belongs(each.coin.card, query) ? fitOf(each.coin) : null;
    const place = fit === null ? null : placeOf(each, fit);
    if (!place || (query.after && !isAfter(place, query.after))) continue;
    fits[place.fit]!.push({ coin: each.coin, place });
    if (fits[0]!.length >= most) break;
  }
  return fits.flat();
}

/** The lists of one moment. Each order is made once, and each coin's figures once, when a list first needs them. */
export function createPadLists({ pads, blast, ...progress }: SavedPads) {
  const coinsOf = ({ cards, rates }: SavedPadCoins, nowMs: number | null) => cards.map((card): Coin => ({ card, nowMs: nowMs ?? 0, rate: rates.get(card.quote.coin_type) }));
  const coins = [...coinsOf(pads, progress.pads_timestamp_ms), ...coinsOf(blast, progress.provenance.timestamp_ms)];
  const ordered = once((order: Order) => ranked(coins, order));

  const names = once(namesOf);
  const listed = (query: PadListQuery, most = Infinity) =>
    found(ordered(query.sort === "new" && query.status === "graduated" ? "graduated" : query.sort), query, query.search === null ? () => 0 : searcher(query.search, names), most);
  const figuresOf = once(figures);
  const row = (coin: Coin, line: boolean): Figures => line ? { ...figuresOf(coin), price_usd_line: dayLine(coin), past_line: coin.card.past_line } : figuresOf(coin);

  return {
    /** The whole list, whatever its `limit` and `offset`. A coin's `place` says what the list ranks it by, and is the cursor of what comes after it. */
    whole: (query: PadListQuery) => listed(query).map(({ coin, place }) => ({ launch_id: place.launchId, place: placeText(place), row: () => row(coin, query.line) })),
    page(query: PadListQuery): PadListPage {
      const { limit, offset, line } = query;
      const places = listed(query, offset + limit + 1);
      const shown = places.slice(offset, offset + limit);
      const more = places.length > offset + limit;
      return {
        coins: shown.map(({ coin }) => row(coin, line)),
        next_offset: more && !query.after ? offset + limit : null,
        next_cursor: more && query.sort === "graduation" ? placeText(shown.at(-1)!.place) : null,
        ...progress,
      };
    },
  };
}
