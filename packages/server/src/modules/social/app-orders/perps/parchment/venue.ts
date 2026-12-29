import type { Transaction } from "@mysten/sui/transactions";

import { createReadCache } from "@blast/server/modules/social/read-cache.ts";

import { isListedFee, type ListedFee } from "../actions.ts";
import type { ApiConfig, ApiMarket, ApiPayoutLimits, ApiPosition, ParchmentApi } from "./api.ts";
import type { OrderEnd, ParchmentChain, PersonsAccount } from "./chain.ts";
import { MARKETS, PACKAGES, type Category, type Market, type Packages } from "./contracts.ts";
import { closeAt, closeOrLiquidation, largestPart, liquidationPrice, mostMarginFor, partOf, sizeCostPpm, winLimit, type Position, type Result, type Shares } from "./money.ts";
import type { ParchmentSettings } from "./settings.ts";
import { cancelTransaction, closeTransaction, openTransaction, withdrawTransaction, type Account, type Close, type Open } from "./transactions.ts";

/**
 * Parchment for the app: markets, what a trade would do, positions, and the transactions for them. All money is in atoms
 * of USDC and all prices have 18 decimals. Nothing is signed or sent here.
 */
export type Refusal =
  | "off" | "app_update_needed" | "market_unknown" | "market_paused" | "market_closed" | "price_stale" | "leverage" | "too_small" | "too_large" | "market_full"
  | "no_position" | "position_pending" | "min_hold" | "part_too_large" | "part_too_small" | "no_account" | "nothing_to_return"
  | "no_order" | "order_ended" | "too_early" | "quote_changed";
export type Refused = Readonly<{
  refused: Refusal;
  /** The least dollars that work, or the most, in atoms. */
  least?: bigint; most?: bigint;
  /** The largest size that still fits, in atoms. */
  maxSize?: bigint;
  /** Other limits, by their name in the app's answer. */
  limits?: Readonly<Record<string, number>>;
}>;

export type MarketStatus = "open" | "close_only" | "closed" | "paused";
export type MarketFacts = Readonly<{
  market: Market; name: string; category: Category; priceWad: bigint | null; priceAtMs: number | null; stale: boolean;
  change24hBps: number | null; volume24h: bigint | null; openInterest: bigint; longOpenInterest: bigint; longsCount: number | null; shortsCount: number | null;
  minLeverage: number; maxLeverage: number; minMargin: bigint; minSize: bigint; closeFeePpm: bigint; winFeeBps: bigint;
  status: MarketStatus; closesAtMs: number | null;
  /** The largest new position, before a person's own limits and before the limit of its win, which needs the leverage. */
  mostNew: Readonly<{ long: bigint; short: bigint }>;
}>;
export type Liquidation = Readonly<{ priceWad: bigint; /** From the price now, as a share of it. */ distanceBps: number }>;
/** The contracts fill at the price of that moment, better or worse than the one shown. */
export type NoPriceLimit = "none";
export type OpenPlan = Readonly<{ open: Open; size: bigint; /** Null when the trade makes the account. */ accountId: string | null }>;
export type OpenQuote = OpenPlan & Readonly<{
  priceWad: bigint; priceAtMs: number; margin: bigint; liquidation: Liquidation;
  /** Leaves the wallet, and can all be lost. */
  spend: bigint;
  /** The largest size that this person could open here now, with this side and leverage. */
  maxSize: bigint;
  /** The most that can come back after fees, for a close within the first hour. Parchment closes a position at its limit by itself, so no request is paid for. The pool's cash at the fill decides the last word. */
  mostReturned: bigint;
  priceLimit: NoPriceLimit;
}>;
export type HeldPosition = Readonly<{
  positionId: bigint; accountId: string; market: Market; isLong: boolean; openedAtMs: number; leverage: number; margin: bigint; size: bigint; entryWad: bigint;
  liquidationWad: bigint; liquidationDistanceBps: number | null; priceWad: bigint | null; priceAtMs: number | null;
  /** Null without a fresh price, or while the limit of its win isn't known. */
  ifClosedNow: Result | null; mostReturned: bigint | null; maxClosePartBps: number; closesAtMs: number | null; closing: boolean;
}>;
export type ClosePlan = Readonly<{ close: Close; accountId: string; isLong: boolean }>;
export type CloseQuote = ClosePlan & Readonly<{
  priceWad: bigint; priceAtMs: number; before: HeldPosition;
  /** What closes. */
  margin: bigint; size: bigint; blastFeeBps: bigint;
  /** At the price now. Null while the limit of the win isn't known; closing works all the same. */
  result: Result | null;
  priceLimit: NoPriceLimit;
  /** Parchment closes everything when the part no longer fits at the fill, or the position is near its liquidation price. */
  mayCloseAll: boolean;
}>;
export type WithdrawPlan = Readonly<{ accountId: string; atoms: bigint }>;
/** How a request ended, with the money of a close: what it brought at once after the request's fee, what still waits, and the profit or loss with every fee. */
export type RequestEnd = OrderEnd & Readonly<{ takenBack: boolean; paid: Readonly<{ returns: bigint; waiting: bigint; profit: bigint }> | null }>;
/** `accountId` null: the wallet's own, or a new one. */
export type OpenAsk = Readonly<{ owner: string; accountId: string | null; marketId: string; isLong: boolean; leverage: number; spend: bigint; listedFee: ListedFee }>;

type PersonRead = Readonly<{ accounts: Awaited<ReturnType<ParchmentApi["accounts"]>>; found: readonly ApiPosition[]; limits: ReadonlyMap<bigint, bigint>; closing: ReadonlySet<bigint> }>;

const BPS = 10_000n;
const FAR = 10n;
const above0 = (value: bigint) => (value > 0n ? value : 0n);
const lower = (a: bigint, b: bigint) => (a < b ? a : b);
const up = (value: bigint, by: bigint) => (value + by - 1n) / by;
const distanceBps = (from: bigint, to: bigint) => Number((from > to ? from - to : to - from) * BPS / from);

const venueMarket = (id: string) => MARKETS.find(({ objectId }) => objectId === id);

/** Parchment says how old a price may be when it fills. Past that, no price is shown as today's. */
function freshPrice({ price }: ApiMarket, now: number): Readonly<{ priceWad: bigint; priceAtMs: number }> | null {
  const { priceWad, timestampMs, maxAgeMs, status } = price;
  return priceWad !== null && priceWad > 0n && timestampMs !== null && status === "live" && now - timestampMs <= maxAgeMs ? { priceWad, priceAtMs: timestampMs } : null;
}

function statusOf(market: ApiMarket): MarketStatus {
  if (market.oracleKilled || market.closesPaused || (market.status !== 1 && market.status !== 2)) return "paused";
  if (market.sessionState !== null && market.sessionState !== "open") return "closed";
  return market.status === 1 && market.enabled && !market.delisted && !market.opensPaused && !market.paramsStale ? "open" : "close_only";
}

/** One position, and one transaction, can't be larger. */
const mostAtOnce = ({ maxPositionNotional, maxTxNotional }: ApiMarket["risk"]) => lower(maxPositionNotional, maxTxNotional);
/** What one side of a market can still take. */
function roomOf(market: ApiMarket, isLong: boolean): bigint {
  const [size, winning] = isLong ? [market.maxLongOi - market.longOi, market.maxLongExposure - market.longLockedExposure] : [market.maxShortOi - market.shortOi, market.maxShortExposure - market.shortLockedExposure];
  return above0(lower(size, winning));
}
const marginAfterFee = (marginAtoms: bigint, leverage: bigint, { openTakerFeeBps }: ApiMarket) => marginAtoms - marginAtoms * leverage * openTakerFeeBps / BPS;

/** The largest size that no limit refuses. Nothing fits when that is less than the smallest position. */
function largestSize(market: ApiMarket, limits: ApiPayoutLimits, { isLong, leverage, used }: Readonly<{ isLong: boolean; leverage: bigint; used: bigint }>): bigint {
  const { risk } = market;
  // Parchment holds these two against the size before the opening fee.
  const byPerson = marginAfterFee(above0(lower(mostAtOnce(risk), risk.maxAccountNotional - used)) / leverage, leverage, market);
  const byMarket = roomOf(market, isLong) / leverage;
  const byWins = limits.enabled ? mostMarginFor(limits.params, limits.poolCash, limits.sideBudget - committedOn(limits, market.marketId, isLong), leverage) : null;
  const margin = [byPerson, byMarket, ...(byWins === null ? [] : [byWins])].reduce(lower);
  return margin >= risk.minMargin && margin * leverage >= risk.minNotional ? margin * leverage : 0n;
}
/** A side that isn't listed holds no position. */
const committedOn = ({ sides }: ApiPayoutLimits, marketId: string, isLong: boolean) => sides.find((side) => side.marketId === marketId && side.isLong === isLong)?.committed ?? 0n;

/** `used` is what the account's other positions hold already. */
function refusedSize({ risk, openTakerFeeBps, execFee }: ApiMarket, leverage: bigint, { marginAtoms, margin, used }: Readonly<{ marginAtoms: bigint; margin: bigint; used: bigint }>): Refused | null {
  const needed = risk.minMargin * leverage > risk.minNotional ? risk.minMargin : up(risk.minNotional, leverage);
  const keeps = BPS - leverage * openTakerFeeBps;
  if (margin < needed) return { refused: "too_small", ...(keeps > 0n && { least: up(needed * BPS, keeps) + execFee }) };
  const room = above0(lower(mostAtOnce(risk), risk.maxAccountNotional - used));
  return marginAtoms * leverage > room ? { refused: "too_large", most: room / leverage + execFee } : null;
}

const held = (position: ApiPosition, limit: bigint | null): Position & Readonly<{ liquidationWad: bigint }> => ({
  isLong: position.isLong, margin: position.margin, size: position.notional, winningSize: position.winningExposure, entryWad: position.entryWad, liquidationWad: position.bustWad,
  deadbandPpm: position.deadbandPpm, sizeCostPpm: position.sizeCostPpm, winCurvePpm: position.winCurveCPpm, closeFeePpm: position.closeFeePpm, winFeeBps: position.winFeeBps,
  longHoldBps: position.longHoldExtraBps, winLimit: limit,
});

/** The smallest part that can close. When the account can't pay the request's fee the part pays it, and then it needs the margin of a whole position. */
const leastPart = ({ risk, execFee }: ApiMarket, { partialCloseMinSlice: least }: ApiConfig, free: bigint) => ({ margin: free < execFee ? risk.minMargin : least.margin, size: least.notional });
const smallerThan = (position: Position, least: ReturnType<typeof leastPart>) => position.margin < least.margin || position.size < least.size;
function mostPart(position: Position, { risk }: ApiMarket, least: ReturnType<typeof leastPart>): number {
  const most = largestPart(position, { margin: risk.minMargin, size: risk.minNotional });
  return smallerThan(partOf(position, BigInt(most)), least) ? 0 : most;
}

/** The request's fee comes out of what closes, so it is taken off here too. */
const afterRequestFee = (result: Result, fee: bigint): Result => ({ ...result, returns: result.returns > fee ? result.returns - fee : 0n, venueFees: result.venueFees + fee });
/** What a win at its limit pays, margin included and every fee off: a price so far away that every curve is past it. */
const atItsLimit = (position: Position, shares: Shares, { execFee }: ApiMarket) => afterRequestFee(closeAt(position, position.isLong ? position.entryWad * FAR : 1n, shares), execFee).returns;

export type ParchmentDependencies = Readonly<{ api: ParchmentApi; chain: ParchmentChain; settings: () => ParchmentSettings; packages?: Packages; now?: () => number }>;

export function createParchment({ api, chain, settings, packages = PACKAGES, now = Date.now }: ParchmentDependencies) {
  /** For a caller whose app has it in its list. The phone refuses every other. */
  const newBuilder = (listed: ListedFee) => {
    const { builder } = settings();
    return builder?.newTrades && isListedFee(listed, builder.id, builder.feeBps) ? { id: builder.id, feeBps: builder.feeBps } : null;
  };
  const shares = ({ trim }: ApiConfig, builder: Readonly<{ feeBps: number }> | null): Shares => ({ winShareBps: trim.maxShareBps, blastFeeBps: BigInt(builder?.feeBps ?? 0) });
  const marketNow = async (marketId: string) => (await api.markets()).find((market) => market.marketId === marketId);

  async function markets(): Promise<readonly MarketFacts[]> {
    const [live, stats, limits] = await Promise.all([api.markets(), api.stats().catch(() => []), api.payoutLimits().catch(() => null)]);
    return live.flatMap((market) => {
      const known = venueMarket(market.marketId);
      if (!known) return [];
      const price = freshPrice(market, now());
      const day = stats.find(({ marketId }) => marketId === market.marketId);
      const holders = (isLong: boolean) => (limits?.enabled ? limits.sides.find((side) => side.marketId === market.marketId && side.isLong === isLong)?.positions ?? 0 : null);
      return [{
        market: known, name: known.name, category: known.category, priceWad: market.price.priceWad, priceAtMs: market.price.timestampMs, stale: price === null,
        change24hBps: price && day?.price24hAgoWad ? Number((price.priceWad - day.price24hAgoWad) * BPS / day.price24hAgoWad) : null, volume24h: day?.volume24h ?? null,
        openInterest: market.longOi + market.shortOi, longOpenInterest: market.longOi, longsCount: holders(true), shortsCount: holders(false),
        minLeverage: Number(market.risk.minLeverage), maxLeverage: Number(market.risk.maxLeverage), minMargin: market.risk.minMargin, minSize: market.risk.minNotional,
        closeFeePpm: market.impact.closeFeePpm, winFeeBps: market.winFeeBps, status: statusOf(market), closesAtMs: market.sessionEndsAtMs,
        mostNew: { long: lower(mostAtOnce(market.risk), roomOf(market, true)), short: lower(mostAtOnce(market.risk), roomOf(market, false)) },
      }];
    });
  }

  /** The account that a trade uses, and what its positions already hold. */
  async function accountFor(owner: string, accountId: string | null, signal: AbortSignal): Promise<Readonly<{ account: PersonsAccount | null; used: bigint }> | null> {
    const mine = await chain.accounts(owner, signal);
    const account = accountId === null ? mine[0] ?? null : mine.find((each) => each.accountId === accountId);
    if (account === undefined) return null;
    return { account, used: account ? (await accountsOf(owner)).find((each) => each.accountId === account.accountId)?.openNotional ?? 0n : 0n };
  }

  async function quoteOpen({ owner, accountId, marketId, isLong, leverage, spend, listedFee }: OpenAsk, signal: AbortSignal): Promise<OpenQuote | Refused> {
    if (!settings().open) return { refused: "off" };
    const known = venueMarket(marketId);
    const [market, limits, config, using] = await Promise.all([marketNow(marketId), api.payoutLimits(), api.config(), accountFor(owner, accountId, signal)]);
    const builder = newBuilder(listedFee);
    if (!known || !market) return { refused: "market_unknown" };
    if (!using) return { refused: "no_account" };
    // After an upgrade the older contracts can stop taking requests. Nobody gets in through a door that may close.
    if (config.packageId !== packages.core || config.tradePackageId !== packages.trade) return { refused: "app_update_needed" };
    const status = statusOf(market);
    if (status !== "open") return { refused: status === "closed" ? "market_closed" : "market_paused" };
    const price = freshPrice(market, now());
    if (!price) return { refused: "price_stale" };

    const { risk, impact, execFee } = market;
    const times = BigInt(leverage);
    if (times < risk.minLeverage || times > risk.maxLeverage) return { refused: "leverage", limits: { least_leverage: Number(risk.minLeverage), most_leverage: Number(risk.maxLeverage) } };
    const marginAtoms = spend - execFee;
    const margin = marginAfterFee(marginAtoms, times, market);
    const size = margin * times;
    const wrongSize = refusedSize(market, times, { marginAtoms, margin, used: using.used });
    const maxSize = largestSize(market, limits, { isLong, leverage: times, used: using.used });
    // Whoever pays the most that this names must not be refused again by another limit.
    if (wrongSize?.refused === "too_large") return { ...wrongSize, most: lower(wrongSize.most!, maxSize / times + execFee), maxSize };
    if (wrongSize) return wrongSize;

    const [same, other] = isLong ? [market.longOi, market.shortOi] : [market.shortOi, market.longOi];
    const limit = limits.enabled ? winLimit(limits.params, limits.poolCash, margin, times) : null;
    if (size > maxSize) return { refused: "market_full", maxSize };

    const position: Position = {
      isLong, margin, size, winningSize: size, entryWad: price.priceWad, deadbandPpm: impact.deadbandPpm, winCurvePpm: impact.winCurveCPpm, closeFeePpm: impact.closeFeePpm, winFeeBps: market.winFeeBps, longHoldBps: 0n, winLimit: limit,
      sizeCostPpm: sizeCostPpm({ sameSide: same, otherSide: other, size, freeSkew: impact.sizeCostFreeSkew, skewScale: impact.sizeCostSkewScale, maxPpm: impact.sizeCostMaxPpm }),
    };
    const liquidationWad = liquidationPrice({ isLong, entryWad: price.priceWad, leverage: times, bufferWad: risk.bustBufferWad });
    return {
      open: { market: known, isLong, leverage: times, marginAtoms, depositAtoms: spend, execFeeAtoms: execFee, builder }, accountId: using.account?.accountId ?? null, ...price, margin, size, spend, maxSize,
      liquidation: { priceWad: liquidationWad, distanceBps: distanceBps(price.priceWad, liquidationWad) }, mostReturned: atItsLimit(position, shares(config, builder), market), priceLimit: "none",
    };
  }

  const funds = createReadCache<Awaited<ReturnType<ParchmentApi["accounts"]>>>(1_000, 5_000, now);
  const accountsOf = (owner: string) => funds.read(owner, () => api.accounts(owner));
  /** One read for each person at a time. Their screen asks every second. */
  const people = createReadCache<PersonRead>(1_000, 5_000, now);
  const person = (owner: string) => people.read(owner, async () => {
    const [accounts, found, limits, pending] = await Promise.all([accountsOf(owner), api.positions(owner), api.ownLimits(owner).catch(() => new Map<bigint, bigint>()), api.pendingOrders(owner)]);
    return { accounts, found, limits, closing: new Set(pending.flatMap(({ kind, positionId }) => (kind === "close" && positionId !== null ? [positionId] : []))) };
  });

  async function read(owner: string) {
    const [{ accounts, found, limits, closing }, live, config] = await Promise.all([person(owner), api.markets(), api.config()]);
    const cut = shares(config, settings().builder);
    return found.filter(({ status }) => status === "open").flatMap((position) => {
      const known = venueMarket(position.marketId);
      if (!known) return [];
      const market = live.find(({ marketId }) => marketId === position.marketId);
      const price = market ? freshPrice(market, now()) : null;
      const facts = held(position, limits.get(position.positionId) ?? null);
      // A new position can be in one answer before its limit is in the other. Without it the win would look too large.
      const least = market ? leastPart(market, config, accounts.find(({ accountId }) => accountId === position.accountId)?.free ?? 0n) : null;
      const view: HeldPosition = {
        positionId: position.positionId, accountId: position.accountId, market: known, isLong: position.isLong, openedAtMs: position.openedAtMs, leverage: Number(position.leverage), margin: position.margin,
        size: position.notional, entryWad: position.entryWad, liquidationWad: position.bustWad, liquidationDistanceBps: price ? distanceBps(price.priceWad, position.bustWad) : null,
        priceWad: price?.priceWad ?? null, priceAtMs: price?.priceAtMs ?? null, ifClosedNow: price && market && facts.winLimit !== null ? afterRequestFee(closeOrLiquidation(facts, price.priceWad, cut), market.execFee) : null,
        mostReturned: market && facts.winLimit !== null ? atItsLimit(facts, cut, market) : null,
        maxClosePartBps: market && least && config.partialClose && config.tradePackageId === packages.trade ? mostPart(facts, market, least) : 0,
        closesAtMs: position.autoCloseAtMs, closing: closing.has(position.positionId),
      };
      return [{ view, facts, market, price, cut, least }];
    });
  }

  /** Never asks the switch: a position can always be closed. */
  async function quoteClose(owner: string, positionId: bigint, shareBps: number): Promise<CloseQuote | Refused> {
    const mine = (await read(owner)).find(({ view }) => view.positionId === positionId);
    if (!mine) return { refused: "no_position" };
    const { view: before, facts, market, price, cut, least } = mine;
    if (before.closing) return { refused: "position_pending" };
    if (!market || !least || statusOf(market) === "paused") return { refused: "market_paused" };
    if (now() < before.openedAtMs + market.timing.minHoldMs) return { refused: "min_hold", limits: { from_ms: before.openedAtMs + market.timing.minHoldMs } };
    if (!price) return { refused: "price_stale" };
    if (shareBps !== 10_000 && shareBps > before.maxClosePartBps) return { refused: "part_too_large", limits: { most_share_bps: before.maxClosePartBps } };
    const part = { ...partOf(facts, BigInt(shareBps)), liquidationWad: facts.liquidationWad };
    if (shareBps !== 10_000 && smallerThan(part, least)) return { refused: "part_too_small" };
    const paid = closeOrLiquidation(part, price.priceWad, cut);
    // At the liquidation price nothing stays, whatever the part was.
    const closing = paid.liquidated ? facts : part;
    return {
      close: { market: before.market, positionId, shareBps, execFeeAtoms: market.execFee }, accountId: before.accountId, isLong: before.isLong, ...price, before, margin: closing.margin, size: closing.size, blastFeeBps: cut.blastFeeBps,
      result: facts.winLimit !== null || paid.liquidated ? afterRequestFee(paid, market.execFee) : null, priceLimit: "none", mayCloseAll: shareBps !== 10_000,
    };
  }

  /** Everything that is free in one account, as Sui has it. */
  async function quoteWithdraw(owner: string, accountId: string, signal: AbortSignal): Promise<WithdrawPlan | Refused> {
    if (!(await chain.accounts(owner, signal)).some((mine) => mine.accountId === accountId)) return { refused: "no_account" };
    const atoms = await chain.free(accountId, signal);
    return atoms > 0n ? { accountId, atoms } : { refused: "nothing_to_return" };
  }

  async function paidBy({ end, kind, positionId, money, fee }: OrderEnd): Promise<RequestEnd["paid"]> {
    if (kind === "open" || (end !== "liquidated" && !money)) return null;
    const margin = money?.margin ?? await api.lastMargin(positionId);
    if (!money) return { returns: 0n, waiting: 0n, profit: -margin - fee };
    const { win, lost, queued } = money;
    return { returns: above0(margin - lost + (queued ? 0n : win) - fee), waiting: queued ? win : 0n, profit: win - lost - fee };
  }

  const asAccount = ({ account, capId }: PersonsAccount): Account => ({ account, cap: capId });

  return Object.freeze({
    markets, candles: api.candles, quoteOpen, quoteClose, quoteWithdraw,
    positions: async (owner: string): Promise<readonly HeldPosition[]> => (await read(owner)).map(({ view }) => view),
    accounts: chain.accounts,
    /** What lies in the accounts, and what still has to be paid out. */
    async money(owner: string): Promise<Readonly<{ free: bigint; waiting: bigint }>> {
      const [accounts, waiting] = await Promise.all([accountsOf(owner), api.waiting(owner)]);
      return { free: accounts.reduce((sum, { free }) => sum + free, 0n), waiting };
    },
    /** The first trade makes the account, and the next ones use it. */
    async buildOpen(sender: string, { open, size, accountId }: OpenPlan, signal: AbortSignal): Promise<Transaction | Refused> {
      if (!settings().open) return { refused: "off" };
      const { builder } = settings();
      if (open.builder && !(builder?.newTrades && builder.id === open.builder.id && builder.feeBps === open.builder.feeBps)) return { refused: "quote_changed" };
      const [using, market] = await Promise.all([accountFor(sender, accountId, signal), marketNow(open.market.objectId)]);
      if ((using?.account?.accountId ?? null) !== accountId) return { refused: "quote_changed" };
      if (!using || !market || using.used + size > market.risk.maxAccountNotional) return { refused: "too_large" };
      return openTransaction(sender, packages, using.account ? asAccount(using.account) : null, open, open.builder !== null);
    },
    async buildClose(sender: string, { close, accountId, isLong }: ClosePlan, signal: AbortSignal): Promise<Transaction | Refused> {
      const account = (await chain.accounts(sender, signal)).find((mine) => mine.accountId === accountId);
      return account ? closeTransaction(sender, packages, asAccount(account), close, isLong) : { refused: "no_account" };
    },
    async buildWithdraw(sender: string, { accountId, atoms }: WithdrawPlan, signal: AbortSignal): Promise<Transaction | Refused> {
      const account = (await chain.accounts(sender, signal)).find((mine) => mine.accountId === accountId);
      return account ? withdrawTransaction(sender, packages, asAccount(account), atoms) : { refused: "no_account" };
    },
    /** What is free in the account of a request that was sent. */
    async quoteReturn(owner: string, digest: string, signal: AbortSignal): Promise<WithdrawPlan | Refused> {
      const request = await chain.orderOf(digest, signal);
      return request ? quoteWithdraw(owner, request.accountId, signal) : { refused: "no_order" };
    },
    /** From when the person can take a request back. */
    takeBackFromMs: async (digest: string, signal: AbortSignal): Promise<number | null> => (await chain.orderOf(digest, signal))?.cancelFromMs ?? null,
    /** The person's own way out of a request that nobody filled. It asks only Sui, so it works without Parchment's service. */
    async buildCancel(sender: string, digest: string, signal: AbortSignal): Promise<Transaction | Refused> {
      const request = await chain.orderOf(digest, signal);
      if (!request) return { refused: "no_order" };
      if (now() < request.cancelFromMs) return { refused: "too_early" };
      const [accounts, order] = await Promise.all([chain.accounts(sender, signal), chain.waitingOrder(request.orderId, signal)]);
      const account = accounts.find(({ accountId }) => accountId === request.accountId);
      if (!account) return { refused: "no_account" };
      return order ? cancelTransaction(sender, packages, asAccount(account), order) : { refused: "order_ended" };
    },
    /** How the request in `digest` ended, read from Sui, or null while it still runs. `cancelled` is the person's own way out, when they took it. */
    async orderEnd(digest: string, signal: AbortSignal, cancelled: string | null = null): Promise<RequestEnd | null> {
      const order = await chain.orderOf(digest, signal);
      // Null would say that it still runs, for ever.
      if (!order) throw new Error("This transaction made no request at Parchment.");
      const own = cancelled ? await chain.end(order.orderId, cancelled, signal) : null;
      const last = own ? null : (await api.order(order.orderId)).finalDigest;
      const end = own ?? (last ? await chain.end(order.orderId, last, signal) : null);
      if (last && !end) throw new Error("Sui doesn't show the end that Parchment names.");
      return end && { ...end, takenBack: own !== null && end.end === "not_filled", paid: await paidBy(end) };
    },
  });
}
export type Parchment = ReturnType<typeof createParchment>;
