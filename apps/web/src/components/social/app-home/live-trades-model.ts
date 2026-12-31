/*
 * Home's Live panel as decisions: which trades it lists, in what order, and what one row says.
 * `use-live-trades.ts` brings the trades: the day's newest from the server, each one that lands while
 * Home is open, and the last one the board knows of on a coin that has been quiet for longer.
 */
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { ago, agoText, shortAddress } from "@blast/core/lib/format.ts";
import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeActivityStreamEvent, HomeAmount, HomeFollowingResponse } from "@blast/core/modules/social/contracts/home.ts";
import type { TradeLineModel } from "#web/components/blast-ui/blocks/home/TradeLine.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { numberDecimal, readableUsd, readableUsdWhole } from "#web/lib/market-format.ts";
import { isTestQuoteType } from "#web/lib/test-launches.ts";

import { ANSWER_TTL_MS, type TapeNames } from "../buy-alerts/tape-names.ts";
import { amountText, homeCoinHref } from "../coin-home/home-model.ts";
import { statKey } from "./app-home-live.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";

type LiveCoin = Pick<AppHomeCoin, "coin_type" | "presale_id" | "symbol" | "name" | "icon_url">;

/** One part of a trade: its dollars, and what was paid or received in its own coin. */
export type Fill = Readonly<{ usd: number | null; quote: Pick<HomeAmount, "quote_type" | "quote_symbol" | "quote_decimals" | "atoms"> | null }>;

/** One trade. A transaction that filled in parts is one trade. */
export type LiveTrade = Readonly<{
  /** The transaction, its coin and its side: the same for a trade that landed live and for the server's row of it. */
  id: string;
  atMs: number;
  side: "buy" | "sell" | "join";
  /** Its parts, each once however many feeds report it: by the indexer's row, or by `earlyFill` or `tickerFill` until that row is known. */
  fills: ReadonlyMap<string, Fill>;
  /**
   * The trader's public account, or the wallet when no account names it; neither on a trade nobody reported a trader for.
   * `saidAtMs`: when the server said so. The account may go private after that, so its name lapses as one on the tape does.
   */
  account?: Readonly<{ callsign: string; avatar: string | null; saidAtMs: number }>;
  wallet?: string;
  /** The server's own answer for this trade names no account, so no other read names one either. */
  nobody?: true;
  /** The viewer's own Following read has it. */
  followed?: true;
  /** The indexer's own row for this trade, which a name read asks by. */
  position?: string;
  coin: LiveCoin;
  /** The coin's market cap right after that trade, as the server recorded it. Nothing on this page can work it out. */
  capUsd: number | null;
  /** The server's page ended inside this transaction, so parts of it may be missing. */
  cut?: true;
}>;

/** What the panel keeps of the trades that landed: more than it lists, so Following has older ones to show. */
export const LIVE_KEPT = 200;
export const LIVE_SHOWN = 40;
/** A row of either read: everyone's newest trades, or the ones by people the viewer follows. */
export type ReadEvent = HomeActivityStreamEvent | Extract<HomeFollowingResponse, { mode: "tape" }>["events"][number];
/** One answer of the server, newest first. `saidAtMs`: when it said so, on this device's clock. `more`: it stopped at its limit, with older rows left out. `followed`: it is the viewer's own Following read. */
export type ReadPage = Readonly<{ events: readonly ReadEvent[]; saidAtMs: number; more: boolean; followed?: true }>;
const SIDES = { trade_buy: "buy", trade_sell: "sell", presale_commit: "join" } as const;

/** `checkpoint:slot` of an event cursor: its transaction. */
const transactionOf = (cursor: string) => cursor.split(":", 2).join(":");

/** The transaction, with the coin and the side. */
export function liveTradeId(cursor: string, coinType: string, side: LiveTrade["side"]): string {
  return `${transactionOf(cursor)}|${statKey(coinType)}|${side}`;
}

/** Whether Home lists the coin at all, as its lanes decide it. */
const listed = (coin: Pick<LiveCoin, "name" | "symbol">, quoteType?: string | null) => !hasSlur(coin) && !isTestQuoteType(quoteType);

const capOf = ({ market_cap_usd }: ReadEvent) => market_cap_usd == null ? null : Number(market_cap_usd);

/** Each row once, the newest first. Everyone's feed and Following can both bring it, and an older server says the market cap only in Following's. */
function distinctRows(events: readonly ReadEvent[]): readonly ReadEvent[] {
  const rows = new Map<string, ReadEvent>();
  for (const event of events) {
    if (!rows.has(event.activity_id) || capOf(event) !== null) rows.set(event.activity_id, event);
  }
  return [...rows.values()].toSorted((a, b) => compareEventCursors(b.activity_id, a.activity_id));
}

const fillsOf = ({ activity_id, quote }: ReadEvent): LiveTrade["fills"] =>
  new Map([[activity_id, { usd: quote?.usd == null ? null : Number(quote.usd), quote }]]);

/** The transactions a page may have stopped in the middle of, unless another page goes past them. */
function cutTransactions(pages: readonly ReadPage[]): ReadonlySet<string> {
  const ends = pages.map(({ events, more }) => more && events.length ? transactionOf(events.at(-1)!.activity_id) : null);
  const passed = (end: string) => pages.some(({ events }, i) => ends[i] !== end && events.some(({ activity_id }) => transactionOf(activity_id) === end));
  return new Set(ends.flatMap((end) => end === null || passed(end) ? [] : [end]));
}

/** Who made each row, by the page the server said last: an account that went private since the other page is not named again. */
function traders(pages: readonly ReadPage[]): ReadonlyMap<string, Pick<LiveTrade, "account" | "wallet" | "nobody">> {
  return new Map(pages.toSorted((a, b) => a.saidAtMs - b.saidAtMs).flatMap(({ events, saidAtMs }) => events.map(({ activity_id, actor }) => [
    activity_id, actor.type === "account" ? { account: { callsign: actor.callsign, avatar: actor.avatar_url, saidAtMs } } : { wallet: actor.address, nobody: true },
  ] as const)));
}

/** The server's trades: each transaction once, with each of its parts once. */
export function readTrades(...pages: readonly ReadPage[]): readonly LiveTrade[] {
  const trades = new Map<string, LiveTrade>();
  const cut = cutTransactions(pages);
  const who = traders(pages);
  const mine = new Set(pages.flatMap(({ events, followed }) => followed ? events.map(({ activity_id }) => activity_id) : []));
  for (const event of distinctRows(pages.flatMap(({ events }) => events))) {
    if (event.kind === "presale_claim" || !listed(event.coin, event.quote?.quote_type)) continue;
    const side = SIDES[event.kind];
    const id = liveTradeId(event.activity_id, event.coin.coin_type, side);
    // The last part carries the row: its market cap is the one the whole trade left behind.
    const last = trades.get(id) ?? {
      id, side, atMs: event.occurred_at_ms, position: event.activity_id, fills: new Map(), coin: event.coin, capUsd: capOf(event),
      ...(cut.has(transactionOf(event.activity_id)) && { cut: true }),
      ...who.get(event.activity_id),
    };
    // Nobody the viewer follows, once the last answer names nobody.
    trades.set(id, { ...last, ...(mine.has(event.activity_id) && who.get(event.activity_id)?.account && { followed: true }), fills: new Map([...last.fills, ...fillsOf(event)]) });
  }
  return [...trades.values()];
}

/** The last trade the board knows on each of its coins. Its trader is not in that read. */
export function boardTrades(rows: readonly AppHomeCoin[]): readonly LiveTrade[] {
  return rows.flatMap((row) => {
    const last = row.last_trade;
    if (!last?.side || !listed(row, row.quote.type)) return [];
    return [{
      // With its time and side: the coin's next trade is news, and never takes this one's place under a reader.
      id: `${LAST}${statKey(row.coin_type)}|${last.at_ms}|${last.side}`, side: last.side, atMs: last.at_ms, coin: row, capUsd: null,
      fills: new Map([["last", { usd: last.usd === null ? null : Number(last.usd), quote: null }]]),
    }];
  });
}

const TICKER = "~";
/** What the ticker calls a part. It can stand for a whole transaction, so it gives way to the indexer's rows. */
export const tickerFill = (id: string) => `${TICKER}${id}`;
const byTicker = (key: string) => key.startsWith(TICKER);
const EARLY = "?";
/** What a part is called while its trade is only seen executed. The indexer's row of that part takes its place, amount and dollars both. */
export const earlyFill = (cursor: string) => `${EARLY}${cursor}`;
/** Whether these parts have the indexer's row of an early one. */
const settled = (key: string, fills: LiveTrade["fills"]) => key.startsWith(EARLY) && fills.has(key.slice(EARLY.length));

const sameFill = (a: Fill, b: Fill) => a.usd === b.usd && a.quote?.atoms === b.quote?.atoms && a.quote?.quote_type === b.quote?.quote_type;

/**
 * A trade's parts with one more report. The same part again is that part, and only its missing dollars are filled in. The
 * ticker's is the exception: it corrects its own trade in place, so its last word stands.
 */
function withFills(known: LiveTrade["fills"], report: LiveTrade["fills"]): LiveTrade["fills"] {
  let fills = known;
  for (const [key, fill] of report) {
    const byPart = [...fills.keys()].some((other) => !byTicker(other));
    if ((byTicker(key) && byPart) || settled(key, fills)) continue;
    const before = fills.get(key);
    if (before && (byTicker(key) ? sameFill(before, fill) : before.usd !== null || fill.usd === null)) continue;
    fills = new Map([...byTicker(key) || byPart ? fills : [], [key, fill]]);
    fills = new Map([...fills].filter(([other]) => !settled(other, fills)));
  }
  return fills;
}

/**
 * The parts known of a trade, with the server's in place of its own rows. The ticker's report can stand for the whole
 * transaction, so it gives way to rows that are all there, and not to a `cut` answer. An early part goes with its row, or
 * with an answer that has the whole transaction.
 */
function serverFills(known: LiveTrade["fills"], { fills, cut }: LiveTrade): LiveTrade["fills"] {
  const rows = [...known].filter(([key]) => !byTicker(key) && (cut ? !settled(key, fills) : !key.startsWith(EARLY)));
  if (cut && [...known.keys()].some(byTicker)) return known;
  const joined = new Map(rows);
  for (const [key, fill] of fills) joined.set(key, fill.usd === null ? joined.get(key) ?? fill : fill);
  return joined;
}

/** The server's newest answer. A transaction it stops in the middle of keeps the parts the answer before it had. */
export function keepParts(before: readonly LiveTrade[], now: readonly LiveTrade[]): readonly LiveTrade[] {
  const known = new Map(before.map((trade) => [trade.id, trade]));
  return now.map((trade) => {
    const whole = trade.cut && known.get(trade.id);
    return whole ? { ...trade, fills: serverFills(whole.fills, trade), cut: whole.cut } : trade;
  });
}

/**
 * The rows the reader holds in place, each as the page knows it now (`known`, also past the end of the panel): a name that
 * is gone or a corrected amount shows there too. The same list while nothing changed, so the caller can keep it.
 */
export function heldTrades(held: readonly LiveTrade[], known: readonly LiveTrade[]): readonly LiveTrade[] {
  const now = new Map(known.map((trade) => [trade.id, trade]));
  const rows = held.map((trade) => now.get(trade.id) ?? trade);
  return rows.every((trade, at) => trade === held[at]) ? held : rows;
}

/** A new trade at the front of what has landed. A later report of the same trade can only add a part or its trader. */
export function landTrade(landed: readonly LiveTrade[], trade: LiveTrade): readonly LiveTrade[] {
  const at = landed.findIndex(({ id }) => id === trade.id);
  if (at < 0) return [trade, ...landed].slice(0, LIVE_KEPT);
  const known = landed[at]!;
  const fills = withFills(known.fills, trade.fills);
  if (fills === known.fills && (known.wallet || !trade.wallet)) return landed;
  return landed.with(at, { ...known, fills, wallet: known.wallet ?? trade.wallet, position: known.position ?? trade.position });
}

/**
 * What landed, as the server's answer has it: its amounts, its market cap, and that nobody is named. The answer's page is
 * short, and a trade that leaves it keeps what it said. Its names stay out: they are good for that answer alone.
 */
export function settleTrades(landed: readonly LiveTrade[], read: readonly LiveTrade[]): readonly LiveTrade[] {
  const answers = new Map(read.map((trade) => [trade.id, trade]));
  if (!landed.some(({ id }) => answers.has(id))) return landed;
  return landed.map((trade) => {
    const said = answers.get(trade.id);
    if (!said) return trade;
    return { ...trade, fills: serverFills(trade.fills, said), wallet: trade.wallet ?? said.wallet, position: trade.position ?? said.position, capUsd: said.capUsd ?? trade.capUsd, nobody: said.nobody };
  });
}

/** These trades without the names the tape has since heard are nobody's (`TapeNames.nobody`): not named, and nobody the viewer follows. */
export function withoutNobody(trades: readonly LiveTrade[], { nobody }: TapeNames): readonly LiveTrade[] {
  if (!nobody?.size) return trades;
  return trades.map((trade) => trade.account && trade.position !== undefined && nobody.has(trade.position)
    ? { ...trade, account: undefined, followed: undefined, nobody: true } : trade);
}

const LAST = "last|";
/** A trade's place on chain; null for the board's last trade of a coin, which has only its time. */
const placeOf = ({ id }: Pick<LiveTrade, "id">) => id.startsWith(LAST) ? null : id.split("|", 1)[0]!;

/** Newest first. Trades of one checkpoint share their time, so their place on chain decides. */
function byNewest(a: LiveTrade, b: LiveTrade): number {
  if (a.atMs !== b.atMs) return b.atMs - a.atMs;
  const [first, second] = [placeOf(a), placeOf(b)];
  if (first === null || second === null) return Number(first === null) - Number(second === null) || (a.id < b.id ? 1 : -1);
  return compareEventCursors(second, first) || (a.id < b.id ? 1 : -1);
}

/** Whether `trade` landed after the ticker's: a report that comes late is not news over what the page already knew. */
export function landedAfter(trade: LiveTrade, ticker: Pick<HomeTickerTrade, "id" | "position" | "atMs">): boolean {
  if (trade.atMs !== ticker.atMs) return trade.atMs > ticker.atMs;
  const place = placeOf(trade);
  return place !== null && compareEventCursors(place, transactionOf(ticker.position ?? ticker.id)) > 0;
}

/**
 * Every trade the panel knows, newest first. The server's row of a trade wins over the one that landed, which adds the
 * parts that row is missing. One with parts missing that nothing else knows is left out: its amount would be wrong. A coin's last trade from the board stands only where neither has a
 * trade of that coin at least as new.
 */
export function mergeTrades(read: readonly LiveTrade[], landed: readonly LiveTrade[], board: readonly LiveTrade[]): readonly LiveTrade[] {
  const trades = new Map<string, LiveTrade>();
  for (const trade of landed) trades.set(trade.id, trade);
  for (const trade of read) {
    const live = trades.get(trade.id);
    if (!live && trade.cut) continue;
    trades.set(trade.id, live ? { ...trade, fills: serverFills(live.fills, trade), wallet: trade.wallet ?? live.wallet } : trade);
  }
  const newest = new Map<string, number>();
  for (const { coin, atMs } of trades.values()) {
    const key = statKey(coin.coin_type);
    newest.set(key, Math.max(newest.get(key) ?? 0, atMs));
  }
  const older = board.filter(({ coin, atMs }) => (newest.get(statKey(coin.coin_type)) ?? 0) < atMs);
  return [...trades.values(), ...older].sort(byNewest);
}

/** The callsigns and the coins the viewer follows. */
export type Followed = Readonly<{ people: ReadonlySet<string>; coins: ReadonlySet<string> }>;

/**
 * Only the trades of people the viewer follows, and of coins the viewer follows. Whose a trade is comes from the server's
 * answer for that trade: the viewer's own Following read, or the account on its row. A wallet never says it, because its
 * owner may have been anonymous when they made the trade. So a trade that just landed joins at the next answer.
 */
export function followedTrades(trades: readonly LiveTrade[], { people, coins }: Followed): readonly LiveTrade[] {
  const keys = new Set([...coins].map(statKey));
  return trades.filter(({ account, followed, coin }) =>
    followed || (account !== undefined && people.has(account.callsign))
    || keys.has(statKey(coin.coin_type)) || (coin.presale_id !== null && keys.has(statKey(coin.presale_id))));
}

/** The names a read brought stand this long, as one on the tape does. */
const lapseOf = ({ saidAtMs }: NonNullable<LiveTrade["account"]>) => saidAtMs + ANSWER_TTL_MS;

/** When a name last lapsed on these trades (0: none has), and when the next one does (null: none is left). */
export function nameLapses(trades: readonly LiveTrade[], nowMs: number): Readonly<{ last: number; next: number | null }> {
  let last = 0;
  let next: number | null = null;
  for (const { account } of trades) {
    if (!account) continue;
    const at = lapseOf(account);
    if (at <= nowMs) last = Math.max(last, at);
    else next = Math.min(next ?? at, at);
  }
  return { last, next };
}

/**
 * Named by the server's answer for this trade alone while it stands, then by the tape's, and by nobody while the device's
 * "Show trader names" is off or either answer says nobody. Who a followed wallet is today says nothing about a trade made before they shared it.
 */
export function whoOf(trade: LiveTrade, names: TapeNames, namedAtMs: number): TradeLineModel["who"] {
  if (trade.account && !names.naming) return null;
  const read = trade.account && namedAtMs < lapseOf(trade.account) ? trade.account : undefined;
  const nobody = trade.nobody || (trade.position !== undefined && names.nobody?.has(trade.position));
  const named = nobody ? undefined : read ?? (trade.position === undefined ? undefined : names.trades.get(trade.position));
  if (named) return { name: named.callsign, src: named.avatar, toneKey: named.callsign, href: profilePath(named.callsign) };
  return trade.wallet === undefined ? null : { name: shortAddress(trade.wallet, 4, 4), toneKey: trade.wallet, href: `/wallet/${trade.wallet}` };
}

const DID = { buy: "bought", sell: "sold", join: "joined with" } as const;

/** The parts' dollars together; null while one has no price. */
const dollarsOf = (parts: readonly Readonly<{ usd: number | null }>[]) =>
  parts.reduce<number | null>((sum, part) => sum === null || part.usd === null ? null : sum + part.usd, 0);

/** The whole trade as the ticker writes an amount: its dollars, null while a part has no price, and what was paid, undefined unless that was one known coin. */
export function paidOf({ fills }: Pick<LiveTrade, "fills">): Readonly<{ usd: string | null; amount: number | undefined; pay: string | undefined }> {
  const parts = [...fills.values()];
  const dollars = dollarsOf(parts);
  const usd = dollars === null ? null : numberDecimal(dollars);
  const { quote } = parts[0] ?? {};
  if (!quote?.quote_symbol || quote.quote_decimals === null || parts.some((part) => part.quote?.quote_type !== quote.quote_type)) return { usd, amount: undefined, pay: undefined };
  const atoms = parts.reduce((sum, part) => sum + BigInt(part.quote!.atoms), 0n);
  return { usd, amount: Number(atoms) / 10 ** quote.quote_decimals, pay: quote.quote_symbol };
}

/** The whole trade in dollars, or in the coin it was paid in when a part has no dollar price. */
export function worthOf({ fills }: Pick<LiveTrade, "fills">): string | null {
  const parts = [...fills.values()];
  const usd = dollarsOf(parts);
  if (usd) return readableUsd(numberDecimal(usd));
  const quotes = parts.flatMap(({ quote }) => quote ?? []);
  const first = quotes[0];
  if (!first || quotes.length < parts.length || quotes.some(({ quote_type }) => quote_type !== first.quote_type)) return null;
  return amountText({ ...first, atoms: String(quotes.reduce((sum, { atoms }) => sum + BigInt(atoms), 0n)) });
}

/**
 * A trade as its line says it. `namedAtMs`: when a name last lapsed, on this device's clock like the reads; `nowMs` is the server's.
 * `hides`: the viewer hides their amounts, and this trade is or may be theirs.
 */
export function tradeLine(trade: LiveTrade, names: TapeNames, { nowMs, namedAtMs }: Readonly<{ nowMs: number; namedAtMs: number }>, hides: (who: string | null) => boolean): TradeLineModel {
  const who = whoOf(trade, names, namedAtMs);
  const amount = hides(trade.account?.callsign ?? trade.wallet ?? null) ? null : worthOf(trade);
  const cap = trade.capUsd === null ? null : readableUsdWhole(numberDecimal(trade.capUsd));
  const { coin } = trade;
  return {
    id: trade.id, side: trade.side, who, amount, cap, age: ago(trade.atMs, nowMs),
    coin: { symbol: coin.symbol, logo: coin.icon_url, toneKey: coin.coin_type, href: homeCoinHref({ ...coin, launch_id: coin.coin_type })! },
    label: `${who?.name ?? "Someone"} ${DID[trade.side]}${amount ? ` ${amount}` : ""} of ${coin.symbol}${cap ? ` at ${cap} market cap` : ""}, ${agoText(trade.atMs, nowMs)}`,
  };
}
