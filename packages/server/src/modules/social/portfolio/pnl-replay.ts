import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PnlReplay, PnlReplayRange } from "@blast/core/modules/social/contracts/pnl.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { atomsToUsdExact } from "@blast/core/modules/social/portfolio/read.ts";
import { outstandingSaleTokensSql, supplyOf } from "@blast/server/modules/social/home/fdv.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { rollingPriceAtSql } from "../prices/price-at.ts";
import { costBasisBook, usdOf, type CostBasisLedger, type CoinLedgerState } from "./cost-basis.ts";
import { readPnlBook, type PnlAssetMetadata } from "./pnl.ts";
import { readWalletHoldings } from "./wallet-holdings.ts";

/**
 * The PnL card's replay: a line to draw and the trades to land on it. Display only: the card ends on
 * the exact figures from the PnL read, so every value here is a JSON number and gaps stay null.
 */
const DAY = 86_400_000;
export const REPLAY_POINTS = 48;
export const REPLAY_TRADES = 100;
const MAX_MARKS = 960;
const USD_UNIT = 1e18;

type Trade = { at: number; id: string; side: "buy" | "sell"; usd: bigint | null };
type Mark = { id: string; coin: string; at: number; atoms: string; decimals: number; basis: bigint };
type Cut = { at: number; marks: Mark[]; realized: bigint };

const dollars = (units: bigint) => Math.round(Number(units) / USD_UNIT * 100) / 100;

/** Walk the book once, cutting it at each sample time and keeping every dated buy and sale. */
function walk(ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[], times: readonly number[], coin?: string) {
  const metadata = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset]));
  const cuts: Cut[] = [];
  const trades: Trade[] = [];
  let realized = 0n;
  let now = 0;
  let budget = MAX_MARKS;
  // The PnL withholds a coin whose balance history is missing, so the line leaves it out too.
  const covered = (id: string) => !ledger.uncoveredAssets?.has(id);
  function cut(coins: ReadonlyMap<string, CoinLedgerState>) {
    const point: Cut = { at: times[cuts.length]!, marks: [], realized };
    for (const [id, state] of coins) {
      const item = metadata.get(id);
      // An unpriced or unknown-cost coin is left out of the line; the card's ≈ already says so.
      if (!state.tracked || state.unknown || !covered(id) || !item || (coin && item.coin_type !== coin) || budget === 0) continue;
      budget--;
      point.marks.push({ id, coin: item.coin_type, at: point.at, atoms: state.tracked.toString(), decimals: item.decimals, basis: state.basis });
    }
    cuts.push(point);
  }
  const included = (id: string) => !coin || metadata.get(id)?.coin_type === coin;
  const book = costBasisBook(ledger, {
    beforeRow(row, coins) {
      const time = Number(row.timestamp_ms);
      if (Number.isSafeInteger(time)) now = time;
      while (cuts.length < times.length && now > times[cuts.length]!) cut(coins);
    },
    onBuy(id, atoms, cost, bought) {
      // A holder reward costs nothing and is no trade.
      if ((bought || (cost !== null && cost > 0n)) && atoms > 0n && included(id)) trades.push({ at: now, id, side: "buy", usd: cost });
    },
    onSale(state, _cost, gain) {
      if (gain !== null && covered(state.asset_id) && included(state.asset_id)) realized += gain;
    },
    onProceeds(id, atoms, proceeds) {
      if (included(id)) trades.push({ at: now, id, side: "sell", usd: proceeds });
    },
  });
  while (cuts.length < times.length) cut(book.coins);
  return { book, cuts, trades, realized };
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

/** The portfolio: trading PnL over the range at evenly spaced cuts, counting the coins that can be valued. */
export async function portfolioReplay(db: ReadableDatabase, ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[],
  now: number, range: PnlReplayRange): Promise<PnlReplay> {
  const end = ledger.observation?.as_of_ms ?? now;
  const first = ledger.rows.map(row => Number(row.timestamp_ms)).find(Number.isSafeInteger);
  const start = range === "all" ? Math.min(end - DAY, (first ?? end) - 1) : end - (range === "1w" ? 7 : 30) * DAY;
  const times = spread(start, end, REPLAY_POINTS);
  const { cuts, trades } = walk(ledger, assets, times);
  const prices = await priceCuts(db, cuts.flatMap(point => point.marks));
  const pnl = cuts.map(point => {
    let open = 0n;
    for (const mark of point.marks) {
      const price = prices.get(mark.at + mark.coin);
      const value = price === undefined ? null : usdOf(atomsToUsdExact(mark.atoms, mark.decimals, price));
      if (value !== null) open += value - mark.basis;
    }
    return point.realized + open;
  });
  const opening = pnl[0] ?? 0n;
  return {
    replay: "portfolio", range, coin_type: null, start_ms: start, end_ms: end,
    points: cuts.map((point, i) => ({ at_ms: point.at, value_usd: dollars(pnl[i]! - opening) })),
    trades: tradeRows(trades, assets, start),
  };
}

/** One coin: its market cap from the first buy to the exit (or now), and each of the owner's trades. */
export async function coinReplay(db: ReadableDatabase, ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[],
  now: number, coin: string): Promise<PnlReplay | null> {
  const asset = assets.find(item => item.coin_type === coin);
  if (!asset) return null;
  const end = ledger.observation?.as_of_ms ?? now;
  const { book, trades } = walk(ledger, assets, [], coin);
  if (!trades.length) return null;
  // A closed position replays to its last sale: the trade ends there.
  const held = [...book.coins.values()].some(state => state.tracked > 0n && assets.some(a => (a.launch_id ?? a.presale_id) === state.asset_id && a.coin_type === coin));
  const start = trades[0]!.at;
  const stop = held ? end : trades.at(-1)!.at;
  const times = [...new Set([...spread(start, Math.max(stop, start + 60_000), REPLAY_POINTS), ...trades.map(t => t.at)])].sort((a, b) => a - b);
  const [prices, supply] = await Promise.all([
    priceCuts(db, times.map(at => ({ coin, at }))),
    db.read<{ supply: string | null; escrowed: string | null; decimals: number }>(`SELECT coalesce(cs.supply, cs.total_supply, ps.total_supply)::text AS supply,
      c.decimals::int AS decimals, CASE WHEN c.presale_id IS NOT NULL THEN (${outstandingSaleTokensSql("c.presale_id")})::text END AS escrowed
      FROM ${BLAST_LAUNCH_COINS} c
      LEFT JOIN chain_read_v1.coins cs ON cs.coin_type = c.coin_type
      LEFT JOIN chain_read_v1.presale_coin_supply ps ON ps.coin_type = c.coin_type
      WHERE c.coin_type = $1 LIMIT 1`, [coin]),
  ]);
  const facts = supply.rows[0];
  const circulating = facts ? supplyOf(facts.supply, facts.escrowed)?.circulating ?? null : null;
  const whole = circulating === null ? null : Number(circulating) / 10 ** (facts?.decimals ?? asset.decimals);
  return {
    replay: "coin", range: null, coin_type: coin, start_ms: start, end_ms: stop,
    points: times.map(at => {
      const price = prices.get(at + coin);
      return { at_ms: at, value_usd: price === undefined || whole === null ? null : Math.round(Number(price) * whole * 100) / 100 };
    }),
    trades: tradeRows(trades, assets, start),
  };
}

export async function readPnlReplay(db: ReadableDatabase, addresses: readonly string[], now: number,
  request: Readonly<{ range: PnlReplayRange } | { coin: string }>, liveMarkets = false): Promise<PnlReplay> {
  const wallet = await readWalletHoldings(db, addresses);
  const { ledger, metadata: assets } = await readPnlBook(db, addresses, wallet, liveMarkets);
  if (!("coin" in request)) return portfolioReplay(db, ledger, assets, now, request.range);
  const replay = await coinReplay(db, ledger, assets, now, request.coin);
  // A coin the owner never traded on Blast has nothing to replay.
  if (!replay) throw new SocialRouteError("not_found");
  return replay;
}
