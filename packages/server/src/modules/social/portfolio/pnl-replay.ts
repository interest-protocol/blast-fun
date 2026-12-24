import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PNL_REPLAY_TRADES, PnlReplay, PnlReplayRange } from "@blast/core/modules/social/contracts/pnl.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { atomsToUsdExact } from "@blast/core/modules/social/portfolio/read.ts";
import { outstandingSaleTokensSql, supplyOf } from "@blast/server/modules/social/home/fdv.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { rollingPriceAtSql } from "../prices/price-at.ts";
import { costBasisBook, usdOf, type CostBasisLedger, type CoinLedgerState } from "./cost-basis.ts";
import { readPnlBook, type PnlAssetMetadata } from "./pnl.ts";
import { readWalletHoldings, type readChainHoldings } from "./wallet-holdings.ts";

/**
 * The PnL card's replay: a line to draw and the trades to land on it. Display only: the card ends on
 * the exact figures from the PnL read, so every value here is a JSON number and gaps stay null.
 */
const DAY = 86_400_000;
export const REPLAY_POINTS = 48;
export const REPLAY_TRADES = 100;
/** The most prices one replay looks up: one for each coin held at each cut. */
const MAX_MARKS = 960;
const USD_UNIT = 1e18;

/** `price`: what the trade itself paid or got for one whole coin. */
type Trade = { at: number; id: string; side: "buy" | "sell"; usd: bigint | null; price?: number };
/** What sales have made so far, and how many of them made something nobody knows. */
type Sold = Readonly<{ realized: bigint; unknown: number }>;
/** One holding of a coin, from the row that brought its first bought coins until none was left. `before`: the sales made by then. */
type Position = { start: number; end: number; firstTrade: number; trades: number; before: Sold };
type Mark = { id: string; coin: string; at: number; atoms: string; decimals: number; basis: bigint };
/** `unknown`: coins were held whose cost is not known, so the cut has no whole result. */
type Cut = { at: number; marks: Mark[]; sold: Sold; unknown: boolean };

const dollars = (units: bigint) => Math.round(Number(units) / USD_UNIT * 100) / 100;

/** Walk the book once, cutting it at each sample time and keeping every dated buy and sale. */
function walk(ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[], times: readonly number[], coin?: string) {
  const metadata = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset]));
  const cuts: Cut[] = [];
  const trades: Trade[] = [];
  const open = new Map<string, Position>();
  const closed = new Map<string, Position>();
  /** When each coin was first held, bought or not. */
  const since = new Map<string, number>();
  let sold: Sold = { realized: 0n, unknown: 0 };
  let now = 0;
  // The PnL withholds a coin whose balance history is missing, so the line leaves it out too.
  const covered = (id: string) => !ledger.uncoveredAssets?.has(id);
  function cut(coins: ReadonlyMap<string, CoinLedgerState>) {
    const point: Cut = { at: times[cuts.length]!, marks: [], sold, unknown: false };
    for (const [id, state] of coins) {
      const item = metadata.get(id);
      // An unpriced or unknown-cost coin is left out of the line; the card's ≈ already says so.
      if (!state.tracked || !item || (coin && item.coin_type !== coin)) continue;
      if (state.unknown || !covered(id)) {
        point.unknown = true;
        continue;
      }
      point.marks.push({ id, coin: item.coin_type, at: point.at, atoms: state.tracked.toString(), decimals: item.decimals, basis: state.basis });
    }
    cuts.push(point);
  }
  const included = (id: string) => !coin || metadata.get(id)?.coin_type === coin;
  const priceOf = (id: string, atoms: bigint, usd: bigint | null) => {
    const decimals = metadata.get(id)?.decimals;
    return usd === null || atoms === 0n || decimals === undefined ? undefined : Number(usd) / USD_UNIT / (Number(atoms) / 10 ** decimals);
  };
  const holds = (id: string) => {
    if (!since.has(id)) since.set(id, now);
    if (!open.has(id)) open.set(id, { start: now, end: now, firstTrade: trades.length, trades: 0, before: sold });
  };
  const book = costBasisBook(ledger, {
    beforeRow(row, coins) {
      const time = Number(row.timestamp_ms);
      if (Number.isSafeInteger(time)) now = time;
      while (cuts.length < times.length && now > times[cuts.length]!) cut(coins);
    },
    onBuy(id, atoms, cost, bought) {
      holds(id);
      // A holder reward costs nothing and is no trade. What a claim cost is not what the coin was worth that day.
      if ((bought || (cost !== null && cost > 0n)) && atoms > 0n && included(id)) {
        trades.push({ at: now, id, side: "buy", usd: cost, price: bought ? priceOf(id, atoms, cost) : undefined });
      }
    },
    onTransfer(state) {
      if (state.tracked === 0n) open.delete(state.asset_id);
      else holds(state.asset_id);
    },
    onSale(state, _cost, gain) {
      if (included(state.asset_id)) {
        sold = gain !== null && covered(state.asset_id)
          ? { ...sold, realized: sold.realized + gain }
          : { ...sold, unknown: sold.unknown + 1 };
      }
      const position = open.get(state.asset_id);
      if (state.tracked > 0n || !position) return;
      closed.set(state.asset_id, { ...position, end: now, trades: trades.length - position.firstTrade });
      open.delete(state.asset_id);
    },
    onProceeds(id, atoms, proceeds) {
      if (included(id)) trades.push({ at: now, id, side: "sell", usd: proceeds, price: priceOf(id, atoms, proceeds) });
    },
  });
  while (cuts.length < times.length) cut(book.coins);
  return { book, cuts, trades, open, closed, since };
}

export async function priceCuts(db: ReadableDatabase, requests: readonly { coin: string; at: number }[]) {
  const prices = new Map<string, string>();
  if (!requests.length) return prices;
  const { rows } = await db.read<{ coin: string; cut: string; price: string }>(`SELECT m.coin, m.at_ms::text AS cut, p.usd_price::text AS price
    FROM unnest($1::text[], $2::bigint[]) AS m(coin, at_ms)
    CROSS JOIN LATERAL (${rollingPriceAtSql("m.coin", "m.at_ms")}) p
    WHERE p.as_of_ms <= m.at_ms`, [requests.map(m => m.coin), requests.map(m => m.at)]);
  for (const row of rows) prices.set(row.cut + row.coin, row.price);
  return prices;
}

export function spread(start: number, end: number, count: number) {
  const step = Math.max(1, (end - start) / count);
  return Array.from({ length: count + 1 }, (_, i) => Math.round(start + step * i));
}

function tradeRows(trades: readonly Trade[], assets: readonly PnlAssetMetadata[], start: number) {
  const metadata = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset]));
  return trades.filter(trade => trade.at >= start).slice(-REPLAY_TRADES).map(trade => {
    const item = metadata.get(trade.id);
    return { at_ms: trade.at, side: trade.side, coin_type: item?.coin_type ?? null, symbol: item?.symbol ?? null,
      icon_url: item?.icon_url ?? null, usd: trade.usd === null ? null : Math.max(0, dollars(trade.usd)) };
  });
}

/** Someone who holds many coins gets fewer cuts, evenly spread, so that each one still counts every coin. */
function affordable(cuts: readonly Cut[]): readonly Cut[] {
  const last = cuts.length - 1;
  for (let step = 1; step < last; step++) {
    const kept = cuts.filter((_, i) => i === 0 || (last - i) % step === 0);
    if (kept.reduce((marks, cut) => marks + cut.marks.length, 0) <= MAX_MARKS) return kept;
  }
  return cuts.filter((_, i) => i === 0 || i === last);
}

/** The portfolio: trading PnL over the range at evenly spaced cuts, counting the coins that can be valued. */
export async function portfolioReplay(db: ReadableDatabase, ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[],
  now: number, range: PnlReplayRange): Promise<PnlReplay> {
  const end = ledger.observation?.as_of_ms ?? now;
  const first = ledger.rows.map(row => Number(row.timestamp_ms)).find(Number.isSafeInteger);
  const start = range === "all" ? Math.min(end - DAY, (first ?? end) - 1) : end - (range === "1w" ? 7 : 30) * DAY;
  const times = spread(start, end, REPLAY_POINTS);
  const { cuts: all, trades } = walk(ledger, assets, times);
  const cuts = affordable(all);
  const prices = await priceCuts(db, cuts.flatMap(point => point.marks));
  const pnl = cuts.map(point => {
    let open = 0n;
    for (const mark of point.marks) {
      const price = prices.get(mark.at + mark.coin);
      const value = price === undefined ? null : usdOf(atomsToUsdExact(mark.atoms, mark.decimals, price));
      if (value !== null) open += value - mark.basis;
    }
    return point.sold.realized + open;
  });
  const opening = pnl[0] ?? 0n;
  return {
    replay: "portfolio", range, coin_type: null, start_ms: start, end_ms: end,
    points: cuts.map((point, i) => ({ at_ms: point.at, value_usd: dollars(pnl[i]! - opening) })),
    trades: tradeRows(trades, assets, start),
  };
}

/** Which of a coin's trades a card shows: every one since launch, the open position or the last one sold out. */
export type CoinTrade = typeof PNL_REPLAY_TRADES[number];

type CoinSpan = Readonly<{ start: number; stop: number; trades: readonly Trade[]; before: Sold }>;

function coinSpan(ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[], ids: readonly string[], coin: string, end: number, trade: CoinTrade): CoinSpan | null {
  const { book, trades, open, closed, since } = walk(ledger, assets, [], coin);
  if (trade === "all") {
    // Holder rewards are no trade, so a coin that came as rewards starts with the first of them.
    const received = trades[0]?.side === "buy" ? undefined : ids.map(id => since.get(id)).find(at => at !== undefined);
    const start = received ?? trades[0]?.at;
    if (start === undefined) return null;
    // A closed position replays to its last sale: the trade ends there.
    const held = ids.some(id => (book.coins.get(id)?.tracked ?? 0n) > 0n);
    return { start, stop: held ? end : trades.at(-1)?.at ?? end, trades, before: { realized: 0n, unknown: 0 } };
  }
  const position = ids.map(id => (trade === "open" ? open : closed).get(id)).find(found => found !== undefined);
  if (!position) return null;
  const { start, firstTrade, before } = position;
  return trade === "open"
    ? { start, stop: end, trades: trades.slice(firstTrade), before }
    : { start, stop: position.end, trades: trades.slice(firstTrade, firstTrade + position.trades), before };
}

/** What a cut had made since `before`: sold for more or less than it cost, plus what was still held at that price. */
function profitAt(cut: Cut, price: number | undefined, before: Sold): number | null {
  // After one sale with no known gain there is no whole result any more, as on the card.
  if (cut.unknown || cut.sold.unknown > before.unknown || (cut.marks.length && price === undefined)) return null;
  const open = cut.marks.reduce((total, mark) => total + Number(mark.atoms) / 10 ** mark.decimals * price! - Number(mark.basis) / USD_UNIT, 0);
  return Math.round((Number(cut.sold.realized - before.realized) / USD_UNIT + open) * 100) / 100;
}

async function readCirculating(db: ReadableDatabase, coin: string, decimals: number): Promise<number | null> {
  const { rows: [facts] } = await db.read<{ supply: string | null; escrowed: string | null; decimals: number }>(`SELECT coalesce(cs.supply, cs.total_supply, ps.total_supply)::text AS supply,
      c.decimals::int AS decimals, CASE WHEN c.presale_id IS NOT NULL THEN (${outstandingSaleTokensSql("c.presale_id")})::text END AS escrowed
      FROM ${BLAST_LAUNCH_COINS} c
      LEFT JOIN chain_read_v1.coins cs ON cs.coin_type = c.coin_type
      LEFT JOIN chain_read_v1.presale_coin_supply ps ON ps.coin_type = c.coin_type
      WHERE c.coin_type = $1 LIMIT 1`, [coin]);
  const circulating = facts ? supplyOf(facts.supply, facts.escrowed)?.circulating ?? null : null;
  return circulating === null ? null : Number(circulating) / 10 ** (facts?.decimals ?? decimals);
}

/**
 * One coin: its market cap from the first buy to the exit (or now), and each of the owner's trades. With `trade`, only
 * that position, and what it had made at each point. `price` is the coin's price now, the one the card's figures use.
 */
export async function coinReplay(db: ReadableDatabase, ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[],
  now: number, coin: string, trade?: CoinTrade, price?: number): Promise<PnlReplay | null> {
  const asset = assets.find(item => item.coin_type === coin);
  if (!asset) return null;
  const ids = assets.filter(item => item.coin_type === coin).map(item => item.launch_id ?? item.presale_id!);
  const end = ledger.observation?.as_of_ms ?? now;
  const span = coinSpan(ledger, assets, ids, coin, end, trade ?? "all");
  if (!span) return null;
  const { start, stop, before } = span;
  // The contract carries so many trades, and a point for each of them.
  const trades = span.trades.slice(-REPLAY_TRADES);
  const times = [...new Set([...spread(start, Math.max(stop, start + 60_000), REPLAY_POINTS), ...trades.map(t => t.at)])].sort((a, b) => a - b);
  const [prices, whole] = await Promise.all([priceCuts(db, times.map(at => ({ coin, at }))), readCirculating(db, coin, asset.decimals)]);
  // A trade is a price somebody paid, so a coin with no market price at that moment still has a point there.
  const paid = new Map(trades.flatMap(item => item.price === undefined ? [] : [[item.at, item.price] as const]));
  const priceAt = (at: number) => {
    const known = prices.get(at + coin);
    if (known !== undefined) return Number(known);
    return paid.get(at) ?? (at === end ? price : undefined);
  };
  const rows = ledger.rows.filter(row => Number(row.timestamp_ms) <= stop);
  const cuts = trade ? walk({ ...ledger, rows }, assets, times, coin).cuts : null;
  return {
    replay: "coin", range: null, coin_type: coin, start_ms: start, end_ms: stop,
    points: times.map((at, index) => {
      const known = priceAt(at);
      return {
        at_ms: at, value_usd: known === undefined || whole === null ? null : Math.round(known * whole * 100) / 100,
        ...(cuts && { pnl_usd: profitAt(cuts[index]!, known, before) }),
      };
    }),
    // One coin, so its icon is the card's own: an icon can be a whole image, and here it would come once per trade.
    trades: tradeRows(trades, assets, start).map(row => ({ ...row, icon_url: null })),
  };
}

export type ReplayRequest = Readonly<{ range: PnlReplayRange } | { coin: string; trade?: CoinTrade }>;

export async function readPnlReplay(db: ReadableDatabase, addresses: readonly string[], now: number,
  request: ReplayRequest, liveMarkets = false, readHoldings: typeof readChainHoldings = readWalletHoldings): Promise<PnlReplay> {
  const wallet = await readHoldings(db, addresses);
  const { ledger, metadata: assets } = await readPnlBook(db, addresses, wallet, liveMarkets);
  // The history is not read yet, or too long to read. A line from no rows would say the trader made nothing.
  if (ledger.truncated) throw new SocialRouteError("service_unavailable");
  if (!("coin" in request)) return portfolioReplay(db, ledger, assets, now, request.range);
  const price = wallet.holdings.find(holding => holding.coin_type === request.coin)?.price;
  const replay = await coinReplay(db, ledger, assets, now, request.coin, request.trade, price ? Number(price.usd_price) : undefined);
  // A coin the owner never traded on Blast has nothing to replay.
  if (!replay) throw new SocialRouteError("not_found");
  return replay;
}
