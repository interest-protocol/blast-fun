import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { amountWithSymbol, reserveShortText, routedPaidText, sameCoinType } from "#web/components/social/coins/pay-route.ts";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { KEEPER_GAS_ATOMS, LIMIT_MIN_USD, SWAP_SLIPPAGE_BPS, type DcaOrderRequest, type LimitOrderRequest, type OrderFee } from "./aftermath-orders.ts";

/**
 * Traders set orders in market cap (owner rule 2026-12-17: never lead with a
 * per-token price). Aftermath takes a rate: output units per one input unit,
 * decimal-adjusted. At a fixed supply a market cap is a price, so a target cap
 * converts with the current pair: rate = rate now × (target ÷ cap now) for a
 * sell, and the inverse for a buy.
 */
export type OrderSide = "buy" | "sell";

export type OrderMarket = Readonly<{
  coinType: string;
  symbol: string;
  decimals: number;
  quoteType: string;
  quoteSymbol: string;
  quoteDecimals: number;
  /** The coin's market cap now, in dollars. */
  cap: number;
  /** Quote coins per one coin now (SUI per token). */
  quotePerToken: number;
  /** Dollars per quote coin, for Aftermath's $5 minimum. */
  quoteUsd: number | null;
}>;

/**
 * SUI an order keeps back for its own network fees, on top of the keeper's gas. A routed payment
 * keeps `SUI_FEE_RESERVE_ATOMS` (coin-model.ts: 0.02 SUI, one transaction's fee); an order may sign two (a swap
 * into the quote coin, then the order itself), so it keeps 0.03 SUI, which covers that reserve
 * and the second fee.
 */
export const ORDER_NETWORK_FEE_ATOMS = 30_000_000n;

const human = (atoms: bigint, decimals: number) => Number(atoms) / 10 ** decimals;
const atomsOf = (value: number, decimals: number) => (Number.isFinite(value) && value > 0 ? BigInt(Math.floor(value * 10 ** decimals)) : 0n);

/** The order's rate for a trigger at `cap`: coin per SUI for a buy, SUI per coin for a sell. */
export function rateAt(market: OrderMarket, side: OrderSide, cap: number): number {
  return side === "buy" ? (1 / market.quotePerToken) * (market.cap / cap) : market.quotePerToken * (cap / market.cap);
}

/** The market cap at which an order's rate is reached, at today's supply. */
export function capAt(market: OrderMarket, side: OrderSide, rate: number): number {
  return side === "buy" ? market.cap / (rate * market.quotePerToken) : (market.cap * rate) / market.quotePerToken;
}

/** "20k", "$1.5M", "900" → dollars; null for anything else. */
export function parseCap(text: string): number | null {
  const match = /^\$?\s*(\d+(?:\.\d+)?)\s*([kmb])?$/i.exec(text.trim().replaceAll(",", ""));
  if (!match) return null;
  const scale = { k: 1e3, m: 1e6, b: 1e9 }[(match[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
  const value = Number(match[1]) * scale;
  return value > 0 ? value : null;
}

/** "$13.7K" style, for a typed or preset target. */
export function capText(cap: number): string {
  if (!Number.isFinite(cap) || cap <= 0) return "—";
  const [div, unit] = cap >= 1e9 ? [1e9, "B"] : cap >= 1e6 ? [1e6, "M"] : cap >= 1e3 ? [1e3, "K"] : [1, ""];
  const value = cap / div;
  return `$${value >= 100 || unit === "" ? Math.round(value).toLocaleString("en-US") : value.toFixed(1).replace(/\.0$/, "")}${unit}`;
}

/** The move from now to a target, as "−25%" or "+100%". */
export function moveText(cap: number, target: number): string {
  const percent = Math.round((target / cap - 1) * 100);
  return `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%`;
}

/** What the order spends, and what it gets, by side. */
export function legs(market: OrderMarket, side: OrderSide) {
  const quote = { type: market.quoteType, symbol: market.quoteSymbol, decimals: market.quoteDecimals };
  const coin = { type: market.coinType, symbol: market.symbol, decimals: market.decimals };
  return side === "buy" ? { pay: quote, get: coin } : { pay: coin, get: quote };
}

/** The dollar value of what an order spends, when the quote's dollar rate is known. */
export function spendUsd(market: OrderMarket, side: OrderSide, amount: bigint): number | null {
  if (market.quoteUsd === null) return null;
  const spent = human(amount, side === "buy" ? market.quoteDecimals : market.decimals);
  return side === "buy" ? spent * market.quoteUsd : spent * market.quotePerToken * market.quoteUsd;
}

/** SUI the order takes beyond what it spends: the keeper's gas, once per limit order or per DCA trade. */
export const keeperSui = (trades: number) => KEEPER_GAS_ATOMS * BigInt(Math.max(trades, 1));

/** A buy in SUI keeps back the keeper's gas (`keeper`, null when the order pays in another coin) and the network fee, so Max still places. */
export function orderSpendable(side: OrderSide, balance: bigint | null, keeper: bigint | null): bigint | null {
  if (balance === null || side === "sell" || keeper === null) return balance;
  const reserve = keeper + ORDER_NETWORK_FEE_ATOMS;
  return balance > reserve ? balance - reserve : 0n;
}

/** The coin a buy swaps from, or null to pay with the order's own quote coin: the person's pick, else the routed default. */
export function orderPayChoice(ownType: string, picked: WalletCoinView | null, routedDefault: WalletCoinView | null): WalletCoinView | null {
  const chosen = picked ?? routedDefault;
  return chosen && !sameCoinType(chosen.coinType, ownType) ? chosen : null;
}

/**
 * The placed toast's line: after a swap, both sides of it first (`Paid 25 SUI → 50.12 USDC.`); when the
 * order kept part of the swap's SUI for gas (`placed`, what went into the order), that too.
 */
export function placedSub(pay: Readonly<{ symbol: string; decimals: number }>, paidAtoms: bigint, swapped: bigint | null, market: Pick<OrderMarket, "quoteSymbol" | "quoteDecimals">, placed: bigint | null = swapped): string {
  if (swapped === null) return "It shows under Your orders.";
  const paid = routedPaidText({ atoms: paidAtoms, decimals: pay.decimals, symbol: pay.symbol }, { atoms: swapped, decimals: market.quoteDecimals, symbol: market.quoteSymbol });
  if (placed === null || placed >= swapped) return `Paid ${paid}. It shows under Your orders.`;
  const quote = (atoms: bigint) => amountWithSymbol(atoms, market.quoteDecimals, market.quoteSymbol);
  return `Paid ${paid}; ${quote(placed)} went into the order, ${quote(swapped - placed)} kept for gas. It shows under Your orders.`;
}

/**
 * The paid coin's own check while it is swapped into the quote coin first: a typed amount above
 * what may go is refused with the figures, SUI's kept gas included. Null when it fits.
 */
export function swapPayProblem(amount: bigint, balance: bigint, spendable: bigint | null, pay: Readonly<{ symbol: string; decimals: number }>): string | null {
  const limit = spendable ?? balance;
  if (amount <= limit) return null;
  if (limit >= balance) return `Not enough ${pay.symbol} for this amount.`;
  return reserveShortText(pay, balance, limit);
}

const paysSui = (market: Pick<OrderMarket, "quoteType">) => sameCoinType(market.quoteType, SUI_COIN_TYPE);

/**
 * What the order allocates of a swap's proceeds: all of it, except that proceeds in SUI also pay
 * the keeper's gas and the order's network fee (`ORDER_NETWORK_FEE_ATOMS`). Zero when they cannot.
 */
export function swappedOrderAmount(market: Pick<OrderMarket, "quoteType">, swapped: bigint, keeper: bigint): bigint {
  if (!paysSui(market)) return swapped;
  const left = swapped - keeper - ORDER_NETWORK_FEE_ATOMS;
  return left > 0n ? left : 0n;
}

/** About how many quote atoms a swap of `amount` brings, at wallet prices; null without both prices. */
export function swapEstimate(amount: bigint, pay: Readonly<{ decimals: number; price?: number | null }>, market: Pick<OrderMarket, "quoteUsd" | "quoteDecimals">): bigint | null {
  if (!pay.price || !market.quoteUsd || amount <= 0n) return null;
  const quote = (Number(amount) / 10 ** pay.decimals) * pay.price / market.quoteUsd;
  return Number.isFinite(quote) ? BigInt(Math.floor(quote * 10 ** market.quoteDecimals)) : null;
}

/** The least a swap of `amount` brings: the wallet-price estimate less the swap's slippage and Blast's fee. Null without both prices. */
export function swapFloor(amount: bigint, pay: Readonly<{ decimals: number; price?: number | null }>, market: Pick<OrderMarket, "quoteUsd" | "quoteDecimals">, feeBps: number): bigint | null {
  const estimate = swapEstimate(amount, pay, market);
  return estimate === null ? null : (estimate * BigInt(10_000 - SWAP_SLIPPAGE_BPS - feeBps)) / 10_000n;
}

/** Refused, with the figures, when `estimate` SUI from a swap would not cover the keeper's gas and the network fee. */
export function swapGasProblem(market: Pick<OrderMarket, "quoteType" | "quoteSymbol" | "quoteDecimals">, estimate: bigint | null, keeper: bigint): string | null {
  if (!paysSui(market) || estimate === null) return null;
  const gas = keeper + ORDER_NETWORK_FEE_ATOMS;
  if (estimate > gas) return null;
  const sui = (atoms: bigint) => amountWithSymbol(atoms, market.quoteDecimals, market.quoteSymbol);
  const split = `(${sui(keeper)} keeper, ${sui(ORDER_NETWORK_FEE_ATOMS)} network fee)`;
  // Rounded, the two figures can print alike; then say what is true without a second, equal number.
  if (sui(estimate) === sui(gas)) return `The swap brings no more than the ${sui(gas)} the order keeps for gas ${split}. Pay more.`;
  return `The swap brings about ${sui(estimate)}, and the order keeps ${sui(gas)} for gas ${split}. Pay more.`;
}

const centsDown = (usd: number) => `$${(Math.floor(usd * 100) / 100).toFixed(2)}`;

/**
 * Before swapping into the quote coin, so the swap never lands in an order that cannot be placed:
 * the least the swap brings (`swapFloor`: slippage and Blast's fee off) must cover SUI's gas and,
 * for a limit order, leave the dollar minimum for the order itself. Swapping into SUI needs the paid
 * coin's price to know that, and so does a limit order's minimum. Null when it fits, or for an
 * unpriced DCA into another quote coin (no gas and no minimum to check).
 */
export function swapOrderProblem(
  mode: "limit" | "dca",
  market: OrderMarket,
  swap: Readonly<{ amount: bigint; pay: Readonly<{ symbol: string; decimals: number; price?: number | null }>; keeper: bigint; feeBps: number }>,
): string | null {
  const floor = swapFloor(swap.amount, swap.pay, market, swap.feeBps);
  // Unpriced, the swap's size is unknown: a SUI order cannot check its gas, nor a limit order its minimum.
  if (floor === null) return paysSui(market) || mode === "limit" ? `No price for ${swap.pay.symbol}; pay with another coin.` : null;
  const gas = swapGasProblem(market, floor, swap.keeper);
  if (gas || mode !== "limit") return gas;
  const usd = spendUsd(market, "buy", swappedOrderAmount(market, floor, swap.keeper));
  if (usd === null || usd >= LIMIT_MIN_USD) return null;
  return `This order would get ${centsDown(usd)} after the swap${paysSui(market) ? " and gas" : ""}; the minimum is ${centsDown(LIMIT_MIN_USD)}.`;
}

export type LimitDraft = Readonly<{
  side: OrderSide;
  amount: bigint;
  target: number | null;
  /** Sell only: also sell if the cap falls here. */
  stop: number | null;
  /** The stop-loss switch is on: a missing stop then blocks the order instead of dropping it. */
  stopOn?: boolean;
  expiryMs: number;
}>;

/** Why the order cannot go yet, in one line; null when it can. */
export function limitProblem(market: OrderMarket, draft: LimitDraft, balance: bigint | null, sui: bigint | null): string | null {
  if (draft.amount <= 0n) return "Enter an amount.";
  if (draft.target === null) return "Set a market cap.";
  if (draft.side === "buy" && draft.target >= market.cap) return "A limit buy needs a market cap below now.";
  if (draft.side === "sell" && draft.target <= market.cap) return "A limit sell needs a market cap above now.";
  if (draft.stopOn && draft.stop === null) return "Set a stop-loss market cap.";
  if (draft.stop !== null && draft.stop >= market.cap) return "The stop loss must be below the market cap now.";
  const usd = spendUsd(market, draft.side, draft.amount);
  if (usd !== null && usd < LIMIT_MIN_USD) return `Orders start at $${LIMIT_MIN_USD}.`;
  return fundsProblem(market, draft.side, draft.amount, 1, balance, sui);
}

/** The field an order still needs, asked for once in its sentence's place; null once it has them all. */
export function missingOrderField(mode: "limit" | "dca", side: OrderSide, { amount, target }: Pick<LimitDraft, "amount" | "target">): string | null {
  const hasAmount = amount > 0n;
  if (mode === "dca") return hasAmount ? null : `Set a total to spread over the ${side}s.`;
  if (target !== null) return hasAmount ? null : "Enter an amount.";
  return hasAmount ? `Set a market cap to ${side} at.` : `Set an amount and a market cap to ${side} at.`;
}

function fundsProblem(market: OrderMarket, side: OrderSide, amount: bigint, trades: number, balance: bigint | null, sui: bigint | null): string | null {
  if (balance !== null && amount > balance) return `Not enough ${side === "buy" ? market.quoteSymbol : market.symbol} for this amount.`;
  const extra = keeperSui(trades) + (side === "buy" ? amount : 0n);
  if (sui !== null && extra > sui) return "Not enough SUI for the order and its network fees.";
  return null;
}

export function limitRequest(market: OrderMarket, draft: LimitDraft, walletAddress: string, fee: OrderFee | null): LimitOrderRequest {
  const { pay, get } = legs(market, draft.side);
  return {
    walletAddress,
    allocateCoinType: pay.type,
    allocateCoinAmount: draft.amount,
    buyCoinType: get.type,
    expiryDurationMs: draft.expiryMs,
    outputToInputExchangeRate: rateAt(market, draft.side, draft.target ?? market.cap),
    ...(draft.side === "sell" && draft.stop !== null ? { outputToInputStopLossExchangeRate: rateAt(market, "sell", draft.stop) } : {}),
    ...(fee ? { integratorFee: fee } : {}),
  };
}

/** What a limit order gets at its trigger, in atoms of the coin it buys. */
export function limitReceive(market: OrderMarket, draft: LimitDraft): bigint | null {
  if (draft.target === null || draft.amount <= 0n) return null;
  const { pay, get } = legs(market, draft.side);
  return atomsOf(human(draft.amount, pay.decimals) * rateAt(market, draft.side, draft.target), get.decimals);
}

export type DcaDraft = Readonly<{
  customRecipient?: string;
  side: OrderSide;
  amount: bigint;
  trades: number;
  everyMs: number;
  /** Buy: skip buys above this cap. Sell: skip sells below it. */
  limit: number | null;
  /** The limit switch is on: a missing cap then blocks the order instead of dropping the bound. */
  limitOn?: boolean;
}>;

export function validRecipient(value: string) {
  return /^0x[0-9a-f]{64}$/i.test(value) && !/^0x0+$/i.test(value);
}

export function dcaProblem(market: OrderMarket, draft: DcaDraft, balance: bigint | null, sui: bigint | null): string | null {
  if (draft.amount <= 0n) return "Enter an amount.";
  if (draft.customRecipient !== undefined && !validRecipient(draft.customRecipient)) return "Enter a full Sui wallet address.";
  if (draft.amount / BigInt(draft.trades) === 0n) return `Each ${draft.side} would be too small.`;
  if (draft.limitOn && draft.limit === null) return "Set a market cap limit.";
  if (draft.limit !== null && draft.side === "buy" && draft.limit <= market.cap) return "Set the limit above the market cap now, or buys skip from the start.";
  if (draft.limit !== null && draft.side === "sell" && draft.limit >= market.cap) return "Set the limit below the market cap now, or sells skip from the start.";
  return fundsProblem(market, draft.side, draft.amount, draft.trades, balance, sui);
}

export function dcaRequest(market: OrderMarket, draft: DcaDraft, walletAddress: string, fee: OrderFee | null): DcaOrderRequest {
  const { pay, get } = legs(market, draft.side);
  const perTrade = draft.amount / BigInt(draft.trades);
  // Aftermath's strategy bounds are the least and most each trade may get, in the bought coin's atoms (0 for no bound).
  const minOut = draft.limit === null ? 0n : atomsOf(human(perTrade, pay.decimals) * rateAt(market, draft.side, draft.limit), get.decimals);
  return {
    walletAddress,
    allocateCoinType: pay.type,
    ...(draft.customRecipient ? { customRecipient: draft.customRecipient } : {}),
    allocateCoinAmount: perTrade * BigInt(draft.trades),
    buyCoinType: get.type,
    frequencyMs: draft.everyMs,
    tradesAmount: draft.trades,
    delayTimeMs: 0,
    maxAllowableSlippageBps: 100,
    coinPerTradeAmount: perTrade,
    ...(minOut > 0n ? { strategy: { minPrice: minOut, maxPrice: 2n ** 64n - 1n } } : {}),
    ...(fee ? { integratorFee: fee } : {}),
  };
}

const UNITS: readonly (readonly [number, string])[] = [[86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"]];

/** "1 hour", "4 hours", "1 day". */
export function spanText(ms: number): string {
  const [size, unit] = UNITS.find(([size]) => ms >= size && ms % size === 0) ?? UNITS[2]!;
  const count = Math.round(ms / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "34m", "5h", "6d": time left, rounded down, for a row. */
export function shortSpan(ms: number): string {
  if (ms < 3_600_000) return `${Math.max(1, Math.floor(ms / 60_000))}m`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`;
  return `${Math.floor(ms / 86_400_000)}d`;
}
