import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { AFTERMATH_TYPES, MONEY_PRICE, type PerpsMarket } from "./contract.ts";
import markets from "./markets.json" with { type: "json" };

/** What Sui itself says about Aftermath's markets. Numbers count 10^18ths, below zero in two's complement. */
const { Address: id, U16: u16, U32: u32, U64: u64, U128: u128, U256: u256 } = { Address: bcs.Address, U16: bcs.u16(), U32: bcs.u32(), U64: bcs.u64(), U128: bcs.u128(), U256: bcs.u256() };
const wad = u256.transform({ output: (value) => BigInt.asIntN(256, BigInt(value)), input: (value: bigint) => BigInt.asUintN(256, value) });

const ClearingHouse = bcs.struct("ClearingHouse", {
  id, version: u64, paused: bcs.u8(),
  core: bcs.struct("CoreParams", {
    base_storage_id: u32, collateral_storage_id: u32, base_source_id: u16, collateral_source_id: u16, base_pfs_tolerance: u64, collateral_pfs_tolerance: u64,
    lot_size: u64, tick_size: u64, scaling_factor: wad, collateral_haircut: wad, margin_ratio_initial: wad, margin_ratio_maintenance: wad,
  }),
  fees: bcs.struct("FeesParams", { maker_fee: wad, taker_fee: wad, liquidation_fee: wad, insurance_fund_fee: wad, priority_taker_fee: bcs.option(wad) }),
  twap: bcs.struct("TwapParams", {
    funding_frequency_ms: u64, funding_period_ms: u64, premium_twap_frequency_ms: u64, premium_twap_period_ms: u64, spread_twap_frequency_ms: u64, spread_twap_period_ms: u64,
  }),
  limits: bcs.struct("LimitsParams", {
    min_order_usd_value: wad, max_pending_orders: u64, max_open_interest: wad, max_open_interest_threshold: wad, max_open_interest_position_percent: wad,
    max_book_index_spread: wad, max_index_twap_divergence: wad, max_bad_debt: wad, max_socialize_losses_mr_decrease: wad,
  }),
  state: bcs.struct("MarketState", {
    cum_funding_rate_long: wad, cum_funding_rate_short: wad, funding_last_upd_ms: u64, premium_twap: wad, premium_twap_last_upd_ms: u64,
    spread_twap: wad, spread_twap_last_upd_ms: u64, open_interest: wad, fees_accrued: wad,
  }),
  book: bcs.struct("Orderbook", { id, counter: u64, best_ask_price: bcs.option(u64), best_bid_price: bcs.option(u64) }),
});
const PriceFeedStorage = bcs.struct("PriceFeedStorage", {
  id, storage_id: u32, symbol: bcs.string(),
  feeds: bcs.vector(bcs.struct("PriceFeed", { source_id: u16, from: id, price: u128, timestamp_ms: u64, twap_price: u128, twap_period_ms: u64 })),
});
/** A position as the market keeps it: a dynamic field under the account's number. */
export const Position = bcs.struct("Position", {
  collateral: wad, base_asset_amount: wad, quote_asset_notional_amount: wad, cum_funding_rate_long: wad, cum_funding_rate_short: wad,
  asks_quantity: wad, bids_quantity: wad, pending_orders: u64, initial_margin_ratio: wad,
});

const CLEARING_HOUSE_TYPE = `${AFTERMATH_TYPES}::clearing_house::ClearingHouse<${USDC_COIN_TYPE}>`;
export const POSITION_KEY = `${AFTERMATH_TYPES}::keys::PositionKey`;
/** Sui gives at most this many objects in one answer. */
const OBJECTS = 50;

export const WAD = 10n ** 18n;

/** A price from outside and the time it was made. The contract refuses one older than `goodForMs`. */
type Feed = Readonly<{ price: bigint; average: bigint; atMs: number; goodForMs: number }>;
export type MarketOnChain = Readonly<{
  marketId: string; symbol: string; name: string;
  refs: PerpsMarket;
  /** 0 when it trades. */
  paused: number;
  /** Billionths. */
  lot: bigint; tick: bigint; bestBid: bigint | null; bestAsk: bigint | null;
  /** Of the size: what a leverage must leave, and where a liquidation starts. */
  initialRatio: bigint; maintenanceRatio: bigint;
  takerFee: bigint; makerFee: bigint;
  leastOrderUsd: bigint;
  openInterest: bigint; mostOpenInterest: bigint; openInterestThreshold: bigint; mostShareOfOpenInterest: bigint;
  funding: Readonly<{ long: bigint; short: bigint; updatedAtMs: number; premium: bigint; everyMs: number; periodMs: number }>;
  spread: bigint;
  index: Feed; money: Feed;
}>;
export const LISTED_MARKETS: readonly string[] = markets.map(({ market }) => market);

/** One of several reads. Without `leaveOut` its failure is everybody's. */
function orLeaveOut<Found>(name: string, leaveOut: ((name: string, error: unknown) => void) | undefined, read: () => Found): Found[] {
  try {
    return [read()];
  } catch (error) {
    if (!leaveOut) throw error;
    leaveOut(name, error);
    return [];
  }
}

export function createAftermathChain(client: () => ClientWithCoreApi) {
  async function objects(objectIds: readonly string[], signal?: AbortSignal) {
    const parts = Array.from({ length: Math.ceil(objectIds.length / OBJECTS) }, (_, part) => objectIds.slice(part * OBJECTS, (part + 1) * OBJECTS));
    const answers = await Promise.all(parts.map((part) => client().core.getObjects({ objectIds: part, include: { content: true }, signal })));
    return answers.flatMap((answer) => answer.objects);
  }
  type Read = Awaited<ReturnType<typeof objects>>[number];
  function there(object: Read | undefined): Exclude<Read, Error> {
    if (!object || object instanceof Error) throw new Error("Sui didn't give an object of Aftermath.", { cause: object });
    return object;
  }
  function sharedVersion({ owner, objectId }: Exclude<Read, Error>): string {
    if (owner.$kind !== "Shared") throw new Error(`${objectId} is not a shared object.`);
    return String(owner.Shared.initialSharedVersion);
  }
  function feedOf(content: Uint8Array, storage: number, source: number, goodForMs: string): Feed {
    const read = PriceFeedStorage.parse(content);
    const feed = read.feeds.find(({ source_id }) => source_id === source);
    if (read.storage_id !== storage || !feed) throw new Error(`The price ${read.id} is not the market's.`);
    return { price: BigInt(feed.price), average: BigInt(feed.twap_price), atMs: Number(feed.timestamp_ms), goodForMs: Number(goodForMs) };
  }

  return Object.freeze({
    /**
     * The app's markets with their prices, all from one moment or two that follow each other. One that can't be read
     * fails them all, unless `leaveOut` takes it: then the others still come.
     */
    async markets(signal?: AbortSignal, leaveOut?: (symbol: string, error: unknown) => void): Promise<readonly MarketOnChain[]> {
      const [moneyPrice, ...read] = await objects([MONEY_PRICE.objectId, ...markets.flatMap(({ market, price }) => [market, price])], signal);
      const money = there(moneyPrice);
      const marketAt = ({ symbol, name, market }: (typeof markets)[number], index: number): MarketOnChain => {
        const [house, price] = [there(read[index * 2]), there(read[index * 2 + 1])];
        if (house.type !== CLEARING_HOUSE_TYPE) throw new Error(`${market} is not a market of Aftermath.`);
        const { paused, core, fees, twap, limits, state, book } = ClearingHouse.parse(house.content);
        // The numbers here leave it out, and no market has one.
        if (core.collateral_haircut !== 0n) throw new Error(`${symbol} counts its money at less than its price.`);
        return {
          marketId: market, symbol, name, paused,
          refs: { clearingHouse: { objectId: market, initialSharedVersion: sharedVersion(house) }, price: { objectId: price.objectId, initialSharedVersion: sharedVersion(price) } },
          lot: BigInt(core.lot_size), tick: BigInt(core.tick_size),
          bestBid: book.best_bid_price === null ? null : BigInt(book.best_bid_price), bestAsk: book.best_ask_price === null ? null : BigInt(book.best_ask_price),
          initialRatio: core.margin_ratio_initial, maintenanceRatio: core.margin_ratio_maintenance, takerFee: fees.taker_fee, makerFee: fees.maker_fee,
          leastOrderUsd: limits.min_order_usd_value, openInterest: state.open_interest, mostOpenInterest: limits.max_open_interest,
          openInterestThreshold: limits.max_open_interest_threshold, mostShareOfOpenInterest: limits.max_open_interest_position_percent,
          funding: {
            long: state.cum_funding_rate_long, short: state.cum_funding_rate_short, updatedAtMs: Number(state.funding_last_upd_ms), premium: state.premium_twap,
            everyMs: Number(twap.funding_frequency_ms), periodMs: Number(twap.funding_period_ms),
          },
          spread: state.spread_twap,
          index: feedOf(price.content, core.base_storage_id, core.base_source_id, core.base_pfs_tolerance),
          money: feedOf(money.content, core.collateral_storage_id, core.collateral_source_id, core.collateral_pfs_tolerance),
        };
      };
      return markets.flatMap((listed, index) => orLeaveOut(listed.symbol, leaveOut, () => marketAt(listed, index)));
    },
  });
}
export type AftermathChain = ReturnType<typeof createAftermathChain>;
