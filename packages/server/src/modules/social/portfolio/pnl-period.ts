import { publicWalletBook } from "./public-wallet-book.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PeriodPnl, PeriodPnlEstimate } from "@blast/core/modules/social/contracts/pnl.ts";
import { atomsToUsdExact } from "@blast/core/modules/social/portfolio/read.ts";
import { rollingPriceAtSql } from "../prices/price-at.ts";
import { costBasisBook, usdOf, type CostBasisLedger, type CoinLedgerState } from "./cost-basis.ts";
import { sum, lifetimePnl, readPnlBook, usd, type PnlAssetMetadata } from "./pnl.ts";
import { readWalletHoldings, walletHoldingExactValue, type WalletHoldings } from "./wallet-holdings.ts";

const DAY = 86_400_000;
const MAX_MARKS = 960;
type Mark = { id: string; coin: string; at: number; atoms: string; decimals: number; basis: bigint };
/** `unpriced` names the coins held with no cost basis or identity; they make the point unknown. */
type Sample = { at: number; marks: Mark[]; basis: bigint; realized: bigint | null; known: boolean; unpriced: string[]; capped?: true };

/** Walk the book once. A sale in the interval still uses the original acquisition cost. */
function samplesOf(ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[], start: number, days: number) {
  const metadata = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset]));
  const samples: Sample[] = [];
  let active = false;
  let realized: bigint | null = 0n;
  let acquired: bigint | null = 0n;
  let known = true;
  let budget = MAX_MARKS;
  // Per coin, for the estimate: in-period gains (null once one is unknown) and external transfers.
  const gains = new Map<string, bigint | null>();
  const moved = new Set<string>();
  function snapshot(coins: ReadonlyMap<string, CoinLedgerState>) {
    const index = samples.length;
    const at = start + index * DAY;
    const point: Sample = { at, marks: [], basis: 0n, realized, known, unpriced: [] };
    for (const [id, coin] of coins) {
      if (!coin.tracked) continue;
      const item = metadata.get(id);
      if (!item || coin.unknown) {
        point.known = false;
        point.unpriced.push(id);
        continue;
      }
      if (budget === 0) {
        point.known = false;
        point.capped = true;
        break;
      }
      budget--;
      point.basis += coin.basis;
      point.marks.push({ id, coin: item.coin_type, at, atoms: coin.tracked.toString(), decimals: item.decimals, basis: coin.basis });
    }
    // Only the opening and closing marks of an unknown point are read (for the estimate): an
    // unknown day in between returns its budget, so the closing marks are not starved.
    if (!point.known && index !== 0 && index !== days) {
      budget += point.marks.length;
      point.marks = [];
    }
    samples.push(point);
  }
  const book = costBasisBook(ledger, {
    beforeRow(row, coins) {
      const time = Number(row.timestamp_ms);
      if (!Number.isSafeInteger(time)) known = false;
      while (samples.length < days && time > start + samples.length * DAY) snapshot(coins);
      active = time > start;
    },
    onBuy(_id, _atoms, cost) {
      if (active) acquired = cost === null || acquired === null ? null : acquired + cost;
    },
    onSale(coin, _cost, gain) {
      if (!active) return;
      realized = gain === null || realized === null ? null : realized + gain;
      const previous = gains.get(coin.asset_id);
      gains.set(coin.asset_id, gain === null || previous === null ? null : (previous ?? 0n) + gain);
    },
    onTransfer(coin) {
      // Removing unrealized gains with an external transfer is not a trading loss.
      // Internal transfers have already canceled in the combined custody ledger.
      if (!active) return;
      known = false;
      moved.add(coin.asset_id);
    },
  });
  while (samples.length < days) snapshot(book.coins);
  // The latest wallet price may be later than the final provable receipt.
  // Request the closing mark in the same bounded batch as the opening marks.
  if (ledger.observation) snapshot(book.coins);
  return { book, samples, realized, acquired, known, gains, moved };
}

const markKey = (mark: Mark) => String(mark.at) + mark.coin;
/** Ours: the most marks one statement prices, so several accounts' together stay near what one account's could be. */
const MARKS_PER_READ = 2 * MAX_MARKS;

/** The price at each mark, for all the walks together. The estimate also needs the opening and closing marks of a point with an unpriced coin. */
async function readMarkPrices(db: ReadableDatabase, walks: readonly Sample[][], days: number) {
  const marks = [...new Map(walks.flatMap((samples) => samples.flatMap((point, index) => point.known || index === 0 || index === days ? point.marks : []))
    .map((mark) => [markKey(mark), mark])).values()];
  const prices = new Map<string, string>();
  for (let from = 0; from < marks.length; from += MARKS_PER_READ) {
    const requests = marks.slice(from, from + MARKS_PER_READ);
    const { rows } = await db.read<{ coin: string; cut: string; price: string }>(`SELECT m.coin, m.at_ms::text AS cut, p.usd_price::text AS price
      FROM unnest($1::text[], $2::bigint[]) AS m(coin, at_ms)
      CROSS JOIN LATERAL (${rollingPriceAtSql("m.coin", "m.at_ms")}) p
      WHERE p.as_of_ms <= m.at_ms`, [requests.map(m => m.coin), requests.map(m => m.at)]);
    for (const row of rows) prices.set(row.cut + row.coin, row.price);
  }
  return prices;
}

function valuesOf(samples: readonly Sample[], prices: ReadonlyMap<string, string>) {
  const valueOf = (mark: Mark) => {
    const price = prices.get(markKey(mark));
    return price === undefined ? null : usdOf(atomsToUsdExact(mark.atoms, mark.decimals, price));
  };
  const values = samples.map(point => {
    if (!point.known) return null;
    let value = 0n;
    for (const mark of point.marks) {
      const amount = valueOf(mark);
      if (amount === null) return null;
      value += amount;
    }
    return value;
  });
  return { values, valueOf };
}

/** Each coin's unrealized gain at a point; null for a coin held without a price or cost basis. */
function gainsAt(point: Sample, valueOf: (mark: Mark) => bigint | null) {
  if (point.capped) return null;
  const gains = new Map<string, bigint | null>(point.unpriced.map(id => [id, null]));
  for (const mark of point.marks) {
    const value = valueOf(mark);
    gains.set(mark.id, value === null ? null : value - mark.basis);
  }
  return gains;
}

/** What the bought part of a holding is worth now; null without a price or a known cost. Sent coins are not in it. */
function boughtValue(coin: CoinLedgerState, holding: WalletHoldings["holdings"][number] | undefined, end: number) {
  if (!holding || coin.unknown) return null;
  const balance = BigInt(holding.balance) < coin.tracked ? holding.balance : coin.tracked.toString();
  return usdOf(walletHoldingExactValue({ ...holding, balance }, end));
}

function closingGains(book: ReturnType<typeof costBasisBook>, wallet: WalletHoldings, end: number) {
  const holdings = new Map(wallet.holdings.map(h => [h.launch_id ?? h.presale_id, h]));
  const gains = new Map<string, bigint | null>();
  for (const [id, coin] of book.coins) {
    if (!coin.tracked) continue;
    const value = boughtValue(coin, holdings.get(id), end);
    gains.set(id, value === null ? null : value - coin.basis);
  }
  return gains;
}

/**
 * The interval's PnL over the coins that can be valued: each coin's in-period gains plus the change
 * in its unrealized gain. A coin with an unknown gain, price or cost, or an external transfer in the
 * interval, is left out whole and named. Owner rule (2026-12-17): never leave the PnL blank.
 */
function estimateOf(input: Readonly<{ opening: Map<string, bigint | null> | null; closing: Map<string, bigint | null> | null;
  gains: Map<string, bigint | null>; moved: Set<string>; assets: readonly PnlAssetMetadata[] }>): PeriodPnlEstimate {
  const { opening, closing, gains, moved, assets } = input;
  // Past the mark budget the held coins are not all listed, so none can be named as left out.
  if (!opening || !closing) return null;
  const symbols = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset.symbol]));
  const ids = new Set([...opening.keys(), ...closing.keys(), ...gains.keys(), ...moved]);
  const excluded = new Set<string>();
  let realized = 0n;
  let change = 0n;
  let counted = 0;
  for (const id of ids) {
    const open = opening.has(id) ? opening.get(id)! : 0n;
    const close = closing.has(id) ? closing.get(id)! : 0n;
    const gain = gains.has(id) ? gains.get(id)! : 0n;
    if (open === null || close === null || gain === null || moved.has(id) || !symbols.has(id)) {
      excluded.add((symbols.get(id) || "a coin").slice(0, 64));
      continue;
    }
    realized += gain;
    change += close - open;
    counted++;
  }
  if (counted === 0) return null;
  return { total_usd: usd(realized + change), realized_usd: usd(realized), unrealized_change_usd: usd(change),
    excluded: [...excluded].sort().slice(0, 64) };
}

function endingUnrealized(book: ReturnType<typeof costBasisBook>, wallet: WalletHoldings, end: number) {
  let net: bigint | null = 0n;
  const holdings = new Map(wallet.holdings.map(h => [h.launch_id ?? h.presale_id, h]));
  for (const [id, coin] of book.coins) {
    if (!coin.tracked) continue;
    const value = boughtValue(coin, holdings.get(id), end);
    if (value === null) { net = null; break; }
    net += value - coin.basis;
  }
  return net;
}

function closingGain(values: readonly (bigint | null)[], samples: Sample[], days: number,
  book: ReturnType<typeof costBasisBook>, wallet: WalletHoldings, end: number) {
  const close = samples[days];
  if (!close) return endingUnrealized(book, wallet, end);
  const mark = values[days];
  return mark == null ? null : mark - close.basis;
}

type PeriodBook = Readonly<{ ledger: CostBasisLedger; wallet: WalletHoldings; assets: readonly PnlAssetMetadata[] }>;
type PeriodResult = PeriodPnl & { estimate: PeriodPnlEstimate };

export async function periodResult(db: ReadableDatabase, ledger: CostBasisLedger, wallet: WalletHoldings,
  assets: readonly PnlAssetMetadata[], now: number, period: PeriodPnl["period"]): Promise<PeriodResult> {
  return (await periodResults(db, [{ ledger, wallet, assets }], now, period))[0]!;
}

/** Each account's result, in the same order. Their prices are read together, not account by account. */
export async function periodResults(db: ReadableDatabase, books: readonly PeriodBook[], now: number, period: PeriodPnl["period"]): Promise<readonly PeriodResult[]> {
  const days = period === "1w" ? 7 : 30;
  const started = books.map((book) => startPeriod(book, now, period, days));
  const prices = await readMarkPrices(db, started.flatMap((one) => "walk" in one ? [one.walk.samples] : []), days);
  return started.map((one) => "walk" in one ? one.finish(prices) : one.result);
}

type StartedPeriod = Readonly<{ result: PeriodResult }>
  | Readonly<{ walk: ReturnType<typeof samplesOf>; finish: (prices: ReadonlyMap<string, string>) => PeriodResult }>;

/** All that a result needs but the prices of its marks. */
function startPeriod({ ledger, wallet, assets }: PeriodBook, now: number, period: PeriodPnl["period"], days: number): StartedPeriod {
  const end = ledger.observation?.as_of_ms ?? now;
  const start = end - days * DAY;
  const base = { period, start_ms: start, end_ms: end };
  const current = lifetimePnl(ledger, wallet, assets, now);
  const loading = ledger.truncated || wallet.sync.status !== "ready";
  if (!current.history_complete && loading) {
    return { result: { ...base, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null, daily_usd: [], estimate: null } };
  }
  const walk = samplesOf(ledger, assets, start, days);
  return { walk, finish: (prices) => finishPeriod({ ledger, wallet, assets }, { base, days, current, walk, prices }) };
}

function finishPeriod({ ledger, wallet, assets }: PeriodBook, { base, days, current, walk, prices }: Readonly<{
  base: Pick<PeriodPnl, "period" | "start_ms" | "end_ms">; days: number; current: ReturnType<typeof lifetimePnl>;
  walk: ReturnType<typeof samplesOf>; prices: ReadonlyMap<string, string>;
}>): PeriodResult {
  const end = base.end_ms;
  const { book, samples, realized, acquired, known, gains, moved } = walk;
  const { values, valueOf } = valuesOf(samples, prices);
  const close = samples[days];
  const openGains = gainsAt(samples[0]!, valueOf);
  const closeGains = close ? gainsAt(close, valueOf) : closingGains(book, wallet, end);
  // A coin in the interval that the lifetime figures could not account for stays out too, and so
  // does a held or uncovered coin with no ledger rows: the walk never sees it, so it is named.
  const touched = new Set([...openGains?.keys() ?? [], ...closeGains?.keys() ?? [], ...gains.keys(), ...moved]);
  const unaccounted = current.assets.flatMap(asset => {
    const id = asset.launch_id ?? asset.presale_id!;
    return touched.has(id) && asset.realized_usd === null && asset.basis_usd === null && asset.unrealized_usd === null ? [id] : [];
  });
  const unbooked = [...ledger.heldAssets ?? [], ...ledger.uncoveredAssets ?? []].filter(id => !book.coins.has(id));
  const estimate = estimateOf({ opening: openGains, closing: closeGains,
    gains: new Map([...gains, ...[...unaccounted, ...unbooked].map(id => [id, null] as const)]), moved, assets });
  if (!current.history_complete) return { ...base, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null, daily_usd: [], estimate };
  const opening = values[0] ?? null;
  const initial = opening === null ? null : opening - samples[0]!.basis;
  const daily = samples.slice(0, days).map((point, index) => {
    const mark = values[index];
    return mark == null || initial === null || point.realized === null ? null : usd(mark - point.basis - initial + point.realized);
  });
  const net = closingGain(values, samples, days, book, wallet, end);
  const priced = ledger.observation !== undefined || current.totals.unrealized_usd !== null;
  const delta = known && priced && net !== null && initial !== null ? net - initial : null;
  const change = delta === null ? null : usd(delta);
  const booked = realized === null ? null : usd(realized);
  const total = realized === null || delta === null ? null : usd(realized + delta);
  return { ...base, realized_usd: booked, unrealized_change_usd: change, total_usd: total,
    capital_usd: opening === null || acquired === null || !known ? null : usd(opening + acquired), daily_usd: [...daily, total],
    estimate: total === null ? estimate : { total_usd: total, realized_usd: booked!, unrealized_change_usd: change!, excluded: [] } };
}

/** `estimate` adds the field only for a caller that asked; the default response is unchanged. */
export async function readPeriodPnl(db: ReadableDatabase, addresses: readonly string[], now: number, period: PeriodPnl["period"], estimate = false, liveMarkets = false) {
  const wallet = await readWalletHoldings(db, addresses);
  const { ledger, metadata: assets } = await readPnlBook(db, addresses, wallet, liveMarkets);
  const { estimate: approximate, ...result } = await periodResult(db, ledger, wallet, assets, now, period);
  return estimate ? { ...result, estimate: approximate } : result;
}

/** One wallet, one book. Sum displayed cents so every row reconciles, including rounding. */
export async function walletInterval(db: ReadableDatabase, address: string, period: PeriodPnl["period"], now: number, holdings?: WalletHoldings) {
  const { ledger, assets, lifetime } = await publicWalletBook(db, address, now, holdings);
  const days = period === "1w" ? 7 : 30;
  const end = lifetime.wallet_sync.as_of_ms;
  const unknown = { total_usd: null, realized_usd: null, unrealized_usd: null };
  const cut = lifetime.wallet_sync.checkpoint;
  const invalidTime = ledger.rows.some(row => !Number.isSafeInteger(Number(row.timestamp_ms)) ||
    Number(row.timestamp_ms) > (end ?? 0));
  const incomplete = invalidTime || ledger.rows.some(row => row.kind === "trade_unresolved"
    || (row.kind === "trade_buy" && row.coin_amount === null));
  if (!cut || !end || incomplete || lifetime.wallet_sync.status !== "ready" || !lifetime.history_complete || !lifetime.assets.length) {
    return { address, period, start_ms: end ? end - days * DAY : null, daily_usd: [],
      pnl: { ...lifetime, period, history_complete: lifetime.history_complete && !incomplete, totals: unknown, assets: lifetime.assets.map(asset => ({ ...asset, ...unknown })) } };
  }
  const start = end - days * DAY;
  // Include the close in the historical mark batch even when current prices are newer.
  const snapshot = { ...ledger, observation: { checkpoint: cut, as_of_ms: end } };
  const { samples, gains, moved, known } = samplesOf(snapshot, assets, start, days);
  const { values, valueOf } = valuesOf(samples, await readMarkPrices(db, [samples], days));
  const opening = gainsAt(samples[0]!, valueOf);
  const closing = gainsAt(samples[days]!, valueOf);
  const positions = lifetime.assets.map(asset => {
    const id = asset.launch_id ?? asset.presale_id!;
    const before = !opening ? null : opening.has(id) ? opening.get(id)! : 0n;
    const after = !closing ? null : closing.has(id) ? closing.get(id)! : 0n;
    const gain = gains.has(id) ? gains.get(id)! : 0n;
    const realized = gain === null ? null : usd(gain);
    const change = before === null || after === null || moved.has(id) ? null : usd(after - before);
    return { ...asset, realized_usd: realized, unrealized_usd: change, total_usd: sum([realized, change]) };
  });
  const totals = {
    realized_usd: sum(positions.map(asset => asset.realized_usd)),
    unrealized_usd: sum(positions.map(asset => asset.unrealized_usd)),
    total_usd: sum(positions.map(asset => asset.total_usd)),
  };
  const initial = values[0] == null ? null : values[0] - samples[0]!.basis;
  const daily = samples.slice(0, days).map((point, index) => {
    const mark = values[index];
    return !known || mark == null || initial === null || point.realized === null
      ? null : usd(mark - point.basis - initial + point.realized);
  });
  return { address, period, start_ms: start, daily_usd: [...daily, totals.total_usd],
    pnl: { ...lifetime, period, assets: positions, totals } };
}
