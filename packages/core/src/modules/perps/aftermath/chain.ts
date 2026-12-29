import { bcs } from "@mysten/sui/bcs";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";
import { deriveDynamicFieldID } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import type { PerpsAccount, PerpsMarket } from "./calls.ts";
import { ACCOUNT_CAP_TYPE, AFTERMATH_TYPES, MONEY_PRICE, type SharedRef } from "./contract.ts";
import markets from "./markets.json" with { type: "json" };

/** What Sui itself says about Aftermath's markets and an account. Numbers count 10^18ths, below zero in two's complement. */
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
const Account = bcs.struct("Account", { id, account_id: u64, collateral: u64, active_assistants: bcs.vector(id) });
const AccountCap = bcs.struct("AuthorityCap", { id, for: id });
/** A position as the market keeps it: a dynamic field under the account's number. */
export const Position = bcs.struct("Position", {
  collateral: wad, base_asset_amount: wad, quote_asset_notional_amount: wad, cum_funding_rate_long: wad, cum_funding_rate_short: wad,
  asks_quantity: wad, bids_quantity: wad, pending_orders: u64, initial_margin_ratio: wad,
});
const PositionField = bcs.struct("Field", { id, account_id: u64, value: Position });
const TicketField = bcs.struct("Field", {
  id, ticket_id: id,
  value: bcs.struct("StopOrderTicket", { id, executors: bcs.vector(id), execution_domain: bcs.option(id), gas: u64, account_id: u64, stop_order_type: u64, encrypted_details: bcs.byteVector() }),
});
const SettlementField = bcs.struct("Field", { id, key: bcs.bool(), value: bcs.struct("SettlementPrices", { base_price: bcs.option(wad), collateral_price: bcs.option(wad), enabled: bcs.bool() }) });

const CLEARING_HOUSE_TYPE = `${AFTERMATH_TYPES}::clearing_house::ClearingHouse<${USDC_COIN_TYPE}>`;
export const POSITION_KEY = `${AFTERMATH_TYPES}::keys::PositionKey`;
const SETTLEMENT_KEY = `${AFTERMATH_TYPES}::keys::SettlementPricesKey`;
/** What an account allows one partner, under the partner's number. */
const FeeLimitField = bcs.struct("Field", { id, integrator_id: u32, max_fee: u32 });
const FEE_LIMIT_KEY = `${AFTERMATH_TYPES}::keys::IntegratorConfigKey`;
const TICKET_KEY = `${AFTERMATH_TYPES}::keys::OrderTicketKey`;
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
/** What an account has in one market. `base` and `quote` are below zero for a short. */
export type PositionOnChain = Readonly<{
  margin: bigint; base: bigint; quote: bigint; fundingLong: bigint; fundingShort: bigint; asks: bigint; bids: bigint; orders: number; initialRatio: bigint;
}>;
export type AccountOnChain = Readonly<{
  /** Its number, which the markets know it by. */
  number: bigint; accountId: string; capId: string; refs: PerpsAccount;
  /** USDC atoms outside of every market. */
  free: bigint;
  /** Other people's keys may trade with it. The app never adds one. */
  assisted: boolean;
}>;
/** A stop's ticket. The chain knows neither its market nor its prices, only the hash of both in hex. */
export type TicketOnChain = Readonly<{ id: string; executors: readonly string[]; hash: string }>;

/** The account that the app opens positions with: the oldest that only its owner can use. Null makes a new one. */
export const accountInUse = (accounts: readonly AccountOnChain[]): AccountOnChain | null => accounts.find(({ assisted }) => !assisted) ?? null;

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
    /** The accounts whose owner's key is in the wallet, oldest first. The app makes one; more come from Aftermath's own site. */
    async accounts(owner: string, signal?: AbortSignal): Promise<readonly AccountOnChain[]> {
      const { objects: caps, hasNextPage } = await client().core.listOwnedObjects({ owner, type: ACCOUNT_CAP_TYPE, limit: OBJECTS, include: { content: true }, signal });
      if (hasNextPage) throw new Error("The wallet holds more Aftermath accounts than one page.");
      const keys = caps.map((cap) => {
        // Someone else's key can't be used even when it is listed here, and a plain object needs other bytes than ours.
        if (cap.owner.$kind !== "ConsensusAddressOwner" || cap.owner.ConsensusAddressOwner.owner !== owner) return null;
        return { cap: { objectId: cap.objectId, initialSharedVersion: String(cap.owner.ConsensusAddressOwner.startVersion) }, accountId: AccountCap.parse(cap.content).for };
      }).filter((key) => key !== null);
      if (keys.length === 0) return [];
      const read = await objects(keys.map(({ accountId }) => accountId), signal);
      return keys.map(({ cap, accountId }, index): AccountOnChain => {
        const object = there(read[index]);
        const { account_id: number, collateral, active_assistants: assistants } = Account.parse(object.content);
        return { number: BigInt(number), accountId, capId: cap.objectId, free: BigInt(collateral), assisted: assistants.length > 0, refs: { cap, account: { objectId: accountId, initialSharedVersion: sharedVersion(object) } } };
      }).sort((a, b) => (a.number < b.number ? -1 : 1));
    },
    /** What the account has in each of these markets. A market that it never used is missing. */
    async positions(number: bigint, marketIds: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, PositionOnChain>> {
      const key = u64.serialize(number).toBytes();
      const read = await objects(marketIds.map((market) => deriveDynamicFieldID(market, POSITION_KEY, key)), signal);
      return new Map(marketIds.flatMap((market, index) => {
        const object = read[index];
        // Only an answer that says so means that there is none. A read that failed says nothing.
        if (object instanceof ObjectError && object.reason === "notFound") return [];
        const { account_id: holder, value } = PositionField.parse(there(object).content);
        if (BigInt(holder) !== number) throw new Error("Sui gave a position of another account.");
        return [[market, {
          margin: value.collateral, base: value.base_asset_amount, quote: value.quote_asset_notional_amount, fundingLong: value.cum_funding_rate_long, fundingShort: value.cum_funding_rate_short,
          asks: value.asks_quantity, bids: value.bids_quantity, orders: Number(value.pending_orders), initialRatio: value.initial_margin_ratio,
        }] as const];
      }));
    },
    /** The most that this partner may take from the account's trades, in billionths of the size. Null when its owner never allowed one. */
    async feeLimit(accountId: string, integratorId: number, signal?: AbortSignal): Promise<number | null> {
      const [object] = await objects([deriveDynamicFieldID(accountId, FEE_LIMIT_KEY, u32.serialize(integratorId).toBytes())], signal);
      if (object instanceof ObjectError && object.reason === "notFound") return null;
      return FeeLimitField.parse(there(object).content).max_fee;
    },
    /** Every stop ticket in the account, of any market and also those made elsewhere. */
    async tickets(accountId: string, signal?: AbortSignal): Promise<readonly TicketOnChain[]> {
      const fields: string[] = [];
      for (let cursor: string | null = null; ;) {
        const page: Awaited<ReturnType<ClientWithCoreApi["core"]["listDynamicFields"]>> = await client().core.listDynamicFields({ parentId: accountId, cursor, signal });
        for (const { name, fieldId } of page.dynamicFields) if (name.type === TICKET_KEY) fields.push(fieldId);
        if (!page.hasNextPage) break;
        cursor = page.cursor;
      }
      return (await objects(fields, signal)).flatMap((object) => {
        // It ran or was cancelled since the list.
        if (object instanceof ObjectError && object.reason === "notFound") return [];
        const { ticket_id: ticket, value } = TicketField.parse(there(object).content);
        return [{ id: ticket, executors: value.executors, hash: Buffer.from(value.encrypted_details).toString("hex") }];
      });
    },
    /** Which of these tickets still stand, with their hash now: an owner can change it. One that ran or was cancelled is missing. */
    async standing(tickets: readonly Readonly<{ accountId: string; ticketId: string }>[], signal?: AbortSignal): Promise<ReadonlyMap<string, string>> {
      const read = await objects(tickets.map(({ accountId, ticketId }) => deriveDynamicFieldID(accountId, TICKET_KEY, id.serialize(ticketId).toBytes())), signal);
      return new Map(read.flatMap((object) => {
        if (object instanceof ObjectError && object.reason === "notFound") return [];
        const { ticket_id: ticket, value } = TicketField.parse(there(object).content);
        return [[ticket, Buffer.from(value.encrypted_details).toString("hex")] as const];
      }));
    },
    /** What a transaction of another address needs of these accounts, and the number that the markets know each by. One that can't be read is left out only when `leaveOut` takes it. */
    async accountRefs(accountIds: readonly string[], signal?: AbortSignal, leaveOut?: (accountId: string, error: unknown) => void): Promise<ReadonlyMap<string, Readonly<{ number: bigint; ref: SharedRef }>>> {
      const read = await objects(accountIds, signal);
      return new Map(accountIds.flatMap((accountId, index) => orLeaveOut(accountId, leaveOut, () => {
        const object = there(read[index]);
        return [accountId, { number: BigInt(Account.parse(object.content).account_id), ref: { objectId: accountId, initialSharedVersion: sharedVersion(object) } }] as const;
      })));
    },
    /** The last prices of a market that Aftermath closed for good, or null while it isn't, or can't be left yet. */
    async settlement(marketId: string, signal?: AbortSignal): Promise<Readonly<{ price: bigint; money: bigint }> | null> {
      const [object] = await objects([deriveDynamicFieldID(marketId, SETTLEMENT_KEY, bcs.bool().serialize(false).toBytes())], signal);
      if (object instanceof ObjectError && object.reason === "notFound") return null;
      const { base_price: price, collateral_price: money, enabled } = SettlementField.parse(there(object).content).value;
      return enabled && price !== null && money !== null ? { price, money } : null;
    },
  });
}
export type AftermathChain = ReturnType<typeof createAftermathChain>;
