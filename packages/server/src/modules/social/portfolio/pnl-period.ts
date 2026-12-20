import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PeriodPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import { atomsToUsdExact } from "@blast/core/modules/social/portfolio/read.ts";
import { rollingPriceAtSql } from "../prices/price-at.ts";
import { costBasisBook, usdOf, type CostBasisLedger, type CoinLedgerState } from "./cost-basis.ts";
import { lifetimePnl, pnlMarkets, pnlAssetIds, readPnlAssets, usd, type PnlAssetMetadata } from "./pnl.ts";
import { readPnlLedger } from "./pnl-ledger.ts";
import { readWalletHoldings, walletHoldingExactValue, type WalletHoldings } from "./wallet-holdings.ts";

const DAY = 86_400_000;
const MAX_MARKS = 960;
type Mark = { coin: string; at: number; atoms: string; decimals: number };
type Sample = { at: number; marks: Mark[]; basis: bigint; realized: bigint | null; known: boolean };

/** Walk the book once. A sale in the interval still uses the original acquisition cost. */
function samplesOf(ledger: CostBasisLedger, assets: readonly PnlAssetMetadata[], start: number, days: number) {
  const metadata = new Map(assets.map(asset => [asset.launch_id ?? asset.presale_id, asset]));
  const samples: Sample[] = [];
  let active = false;
  let realized: bigint | null = 0n;
  let acquired: bigint | null = 0n;
  let known = true;
  let budget = MAX_MARKS;
  function snapshot(coins: ReadonlyMap<string, CoinLedgerState>) {
    const at = start + samples.length * DAY;
    const point: Sample = { at, marks: [], basis: 0n, realized, known };
    for (const [id, coin] of coins) {
      if (!coin.tracked) continue;
      const item = metadata.get(id);
      if (!item || coin.unknown || --budget < 0) {
        point.known = false;
        break;
      }
      point.basis += coin.basis;
      point.marks.push({ coin: item.coin_type, at, atoms: coin.tracked.toString(), decimals: item.decimals });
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
    onSale(_coin, _cost, gain) {
      if (active) realized = gain === null || realized === null ? null : realized + gain;
    },
    onTransfer() {
      // Removing unrealized gains with an external transfer is not a trading loss.
      // Internal transfers have already canceled in the combined custody ledger.
      if (active) known = false;
    },
  });
  while (samples.length < days) snapshot(book.coins);
  // The latest wallet price may be later than the final provable receipt.
  // Request the closing mark in the same bounded batch as the opening marks.
  if (ledger.observation) snapshot(book.coins);
  return { book, samples, realized, acquired, known };
}

async function marksOf(db: ReadableDatabase, samples: Sample[]) {
  const requests = samples.flatMap(point => point.known ? point.marks : []);
  const prices = new Map<string, string>();
  if (requests.length) {
    const { rows } = await db.read<{ coin: string; cut: string; price: string }>(`SELECT m.coin, m.at_ms::text AS cut, p.usd_price::text AS price
      FROM unnest($1::text[], $2::bigint[]) AS m(coin, at_ms)
      CROSS JOIN LATERAL (${rollingPriceAtSql("m.coin", "m.at_ms")}) p
      WHERE p.as_of_ms <= m.at_ms`, [requests.map(m => m.coin), requests.map(m => m.at)]);
    for (const row of rows) prices.set(row.cut + row.coin, row.price);
  }
  return samples.map(point => {
    if (!point.known) return null;
    let value = 0n;
    for (const mark of point.marks) {
      const price = prices.get(mark.at + mark.coin);
      const amount = price === undefined ? null : usdOf(atomsToUsdExact(mark.atoms, mark.decimals, price));
      if (amount === null) return null;
      value += amount;
    }
    return value;
  });
}

function endingUnrealized(book: ReturnType<typeof costBasisBook>, wallet: WalletHoldings, end: number) {
  let net: bigint | null = 0n;
  const holdings = new Map(wallet.holdings.map(h => [h.launch_id ?? h.presale_id, h]));
  for (const [id, coin] of book.coins) {
    if (!coin.tracked) continue;
    const holding = holdings.get(id);
    const value = holding && !coin.unknown ? usdOf(walletHoldingExactValue(holding, end)) : null;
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

export async function periodResult(db: ReadableDatabase, raw: CostBasisLedger, wallet: WalletHoldings,
  markets: readonly PnlAssetMetadata[], now: number, period: PeriodPnl["period"]): Promise<PeriodPnl> {
  const { ledger, metadata: assets } = pnlMarkets(raw, markets);
  const end = ledger.observation?.as_of_ms ?? now;
  const days = period === "1w" ? 7 : 30;
  const start = end - days * DAY;
  const base = { period, start_ms: start, end_ms: end };
  const current = lifetimePnl(ledger, wallet, assets, now);
  if (!current.history_complete) return { ...base, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null, daily_usd: [] };
  const { book, samples, realized, acquired, known } = samplesOf(ledger, assets, start, days);
  const values = await marksOf(db, samples);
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
    capital_usd: opening === null || acquired === null || !known ? null : usd(opening + acquired), daily_usd: [...daily, total] };
}

export async function readPeriodPnl(db: ReadableDatabase, addresses: readonly string[], now: number, period: PeriodPnl["period"]) {
  const wallet = await readWalletHoldings(db, addresses);
  const ledger = await readPnlLedger(db, addresses, wallet);
  return periodResult(db, ledger, wallet, await readPnlAssets(db, pnlAssetIds(ledger)), now, period);
}
