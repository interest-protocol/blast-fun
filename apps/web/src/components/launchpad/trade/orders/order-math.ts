import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { amountWithSymbol, routedPaidText, sameCoinType } from "#web/components/social/coins/pay-route.ts";

import { exactNumber } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";

import type { ParsedAmount } from "../amount.ts";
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
  /** The pool the page's price comes from, `<venue>:<object id>`: where the price is checked before an order is signed. */
  poolKey: string;
  /** The coin's market cap now, in dollars. */
  cap: number;
  /** Quote coins per one coin now (SUI per token). */
  quotePerToken: number;
  /** Dollars per quote coin, for Aftermath's $5 minimum. */
  quoteUsd: number | null;
  /** The live price has dropped out and these are its last figures: nothing is sent on them. */
  late?: true;
}>;

/**
 * SUI an order keeps back for its own network fees, on top of the keeper's gas. A routed payment
 * keeps `SUI_FEE_RESERVE_ATOMS` (coin-model.ts: 0.02 SUI, one transaction's fee); an order may sign two (a swap
 * into the quote coin, then the order itself), so it keeps 0.03 SUI, which covers that reserve
 * and the second fee.
 */
export const ORDER_NETWORK_FEE_ATOMS = 30_000_000n;

/** All the SUI an order may cost: the keeper's gas and the network fees. */
export const orderGas = (keeper: bigint) => keeper + ORDER_NETWORK_FEE_ATOMS;

export const human = (atoms: bigint, decimals: number) => Number(atoms) / 10 ** decimals;
const atomsOf = (value: number, decimals: number) => (Number.isFinite(value) && value > 0 ? BigInt(Math.floor(value * 10 ** decimals)) : 0n);

/** The order's rate for a trigger at `cap`: coin per SUI for a buy, SUI per coin for a sell. */
export function rateAt(market: OrderMarket, side: OrderSide, cap: number): number {
  return side === "buy" ? (1 / market.quotePerToken) * (market.cap / cap) : market.quotePerToken * (cap / market.cap);
}

/** The market cap at which an order's rate is reached, at today's supply. */
export function capAt(market: OrderMarket, side: OrderSide, rate: number): number {
  return side === "buy" ? market.cap / (rate * market.quotePerToken) : (market.cap * rate) / market.quotePerToken;
}

/** "20k", "$1.5M", "1,500,000" → dollars; null for anything else, commas that are no thousands grouping included. */
export function parseCap(text: string): number | null {
  const match = /^\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([kmb])?$/i.exec(text.trim());
  if (!match) return null;
  const scale = { k: 1e3, m: 1e6, b: 1e9 }[(match[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
  const value = Number(match[1]!.replaceAll(",", "")) * scale;
  return value > 0 ? value : null;
}

const shortCap = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/** "$13.7K" style, for a typed or preset target. */
export const capText = (cap: number): string => (Number.isFinite(cap) && cap > 0 ? `$${shortCap.format(cap)}` : "—");

const dollars = (maximumFractionDigits: number) => (cap: number) => `$${cap.toLocaleString("en-US", { maximumFractionDigits })}`;

/** Caps told side by side: short, or with as many digits as it takes for two that differ to read apart ("$2,000,000" and "$2,000,100"). */
export function capTexts(...caps: number[]): string[] {
  const written = [capText, dollars(0), dollars(2), dollars(20)].map((write) => caps.map(write));
  return written.find((texts) => new Set(texts).size === new Set(caps).size) ?? written[0]!;
}

/** The move from now to a target, as "−25%" or "+100%". */
export function moveText(cap: number, target: number): string {
  const percent = Math.round((target / cap - 1) * 100);
  return `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%`;
}

/** How far a target sits from the cap now, for the typed percent beside it: "25", "7.5", "0.005". Never a rounded "0" or "100" for a cap that is neither. */
export function percentAway(cap: number, target: number): string {
  const percent = Math.abs(target / cap - 1) * 100;
  if (percent >= 100) return String(Math.round(percent));
  if (percent < 1) return percent.toLocaleString("en-US", { maximumSignificantDigits: 2 });
  return String(Math.floor(percent * 10 + 1e-6) / 10);
}

/** The cap a typed percent away from now: below it for a buy, above it for a sell; null when that is no cap. */
export function capAway(cap: number, side: OrderSide, percent: string): number | null {
  const share = /^[\d.]+$/.test(percent) ? Number(percent) / 100 : 0;
  const target = cap * (side === "buy" ? 1 - share : 1 + share);
  return share > 0 && target > 0 && Number.isFinite(target) ? target : null;
}

/** What the order spends, and what it gets, by side. */
export function legs(market: OrderMarket, side: OrderSide) {
  const quote = { type: market.quoteType, symbol: market.quoteSymbol, decimals: market.quoteDecimals };
  const coin = { type: market.coinType, symbol: market.symbol, decimals: market.decimals };
  return side === "buy" ? { pay: quote, get: coin } : { pay: coin, get: quote };
}

/** Dollars per coin an order spends: the quote coin for a buy, the traded coin for a sell. Null without the quote's dollar rate. */
export function spentCoinUsd(market: OrderMarket, side: OrderSide): number | null {
  if (market.quoteUsd === null) return null;
  return side === "buy" ? market.quoteUsd : market.quotePerToken * market.quoteUsd;
}

/** The dollar value of what an order spends, when the quote's dollar rate is known. */
export function spendUsd(market: OrderMarket, side: OrderSide, amount: bigint): number | null {
  const each = spentCoinUsd(market, side);
  return each === null ? null : human(amount, side === "buy" ? market.quoteDecimals : market.decimals) * each;
}

/** Aftermath's own limits, read from its DCA contract on Sui mainnet, 2026-12-23: trades are counted in one byte, at least a minute apart. */
export const DCA_MAX_TRADES = 255;
const DCA_MIN_EVERY_MS = 60_000;

/** SUI the order takes beyond what it spends: the keeper's gas, once per limit order or per DCA trade. A count no DCA can have is read as one. */
export const keeperSui = (trades: number) => KEEPER_GAS_ATOMS * BigInt(trades >= 1 && trades <= DCA_MAX_TRADES ? trades : 1);

/** A count or a length of time as typed: 0 for nothing yet, NaN for anything but a whole number. Nothing typed is ever read as another number. */
export function wholeNumber(text: string): number {
  const typed = text.trim();
  if (typed === "") return 0;
  return /^\d+$/.test(typed) ? Number(typed) : Number.NaN;
}

/** A buy in SUI keeps back the keeper's gas (`keeper`, null when the order pays in another coin) and the network fee, so Max still places. */
export function orderSpendable(side: OrderSide, balance: bigint | null, keeper: bigint | null): bigint | null {
  if (balance === null || side === "sell" || keeper === null) return balance;
  const reserve = orderGas(keeper);
  return balance > reserve ? balance - reserve : 0n;
}

/** The coin a buy swaps from, or null to pay with the order's own quote coin: the person's pick, else the routed default. */
export function orderPayChoice(ownType: string, picked: WalletCoinView | null, routedDefault: WalletCoinView | null): WalletCoinView | null {
  const chosen = picked ?? routedDefault;
  return chosen && !sameCoinType(chosen.coinType, ownType) ? chosen : null;
}

/**
 * The placed toast's line: after a swap, both sides of it first (`Paid 25 SUI → 50.12 USDC.`); then, when not all of it
 * went into the order (`placed`), where the rest is: SUI pays the gas, and what one order cannot hold stays in the wallet.
 * The few atoms a DCA's trades cannot share are not worth a word.
 */
export function placedSub(pay: Readonly<{ symbol: string; decimals: number }>, paidAtoms: bigint, swapped: bigint | null, market: Pick<OrderMarket, "quoteType" | "quoteSymbol" | "quoteDecimals">, placed: bigint, keeper: bigint): string {
  if (swapped === null) return "It shows under Your orders.";
  const paid = routedPaidText({ atoms: paidAtoms, decimals: pay.decimals, symbol: pay.symbol }, { atoms: swapped, decimals: market.quoteDecimals, symbol: market.quoteSymbol });
  const quote = (atoms: bigint) => amountWithSymbol(atoms, market.quoteDecimals, market.quoteSymbol);
  const left = swappedOrderAmount(market, swapped, keeper) - placed;
  const gas = swapped - placed - left;
  const rest = [...(gas > 0n ? [`${quote(gas)} kept for gas`] : []), ...(left > BigInt(DCA_MAX_TRADES) ? [`${quote(left)} stays in your wallet`] : [])];
  if (rest.length === 0) return `Paid ${paid}. It shows under Your orders.`;
  return `Paid ${paid}; ${[`${quote(placed)} went into the order`, ...rest].join(", ")}. It shows under Your orders.`;
}

const paysSui = (market: Pick<OrderMarket, "quoteType">) => sameCoinType(market.quoteType, SUI_COIN_TYPE);

/**
 * What the order allocates of a swap's proceeds: all of it, except that proceeds in SUI also pay
 * the keeper's gas and the order's network fee (`ORDER_NETWORK_FEE_ATOMS`). Zero when they cannot.
 */
export function swappedOrderAmount(market: Pick<OrderMarket, "quoteType">, swapped: bigint, keeper: bigint): bigint {
  if (!paysSui(market)) return swapped;
  const left = swapped - orderGas(keeper);
  return left > 0n ? left : 0n;
}

/** About how many quote atoms a swap of `amount` brings, at wallet prices; null without both prices. */
export function swapEstimate(amount: bigint, pay: Readonly<{ decimals: number; price?: number | null }>, market: Pick<OrderMarket, "quoteUsd" | "quoteDecimals">): bigint | null {
  if (!pay.price || !market.quoteUsd || amount <= 0n) return null;
  const quote = (Number(amount) / 10 ** pay.decimals) * pay.price / market.quoteUsd;
  return Number.isFinite(quote) ? BigInt(Math.floor(quote * 10 ** market.quoteDecimals)) : null;
}

/** The least a swap may be quoted at after it was shown to bring `shown`: a price that moves by itself asks nothing within the slippage. */
export const leastAgreed = (shown: bigint) => (shown * BigInt(10_000 - SWAP_SLIPPAGE_BPS)) / 10_000n;

/** The least a swap of `amount` brings: the wallet-price estimate less the swap's slippage and Blast's fee. Null without both prices. */
export function swapFloor(amount: bigint, pay: Readonly<{ decimals: number; price?: number | null }>, market: Pick<OrderMarket, "quoteUsd" | "quoteDecimals">, feeBps: number): bigint | null {
  const estimate = swapEstimate(amount, pay, market);
  return estimate === null ? null : (estimate * BigInt(10_000 - SWAP_SLIPPAGE_BPS - feeBps)) / 10_000n;
}

/** What an order asking for the minimum is sized for, so a small price move does not refuse it. */
const MINIMUM_TARGET_USD = LIMIT_MIN_USD * 1.01;

/** `value` in atoms, rounded up to three figures: an amount a person can read ("9.02"), never under what was asked. */
function neatAtoms(value: number, decimals: number): bigint | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const step = Math.floor(Math.log10(value)) - 2;
  const scale = decimals + step;
  return scale < 0 ? BigInt(Math.ceil(value * 10 ** decimals)) : BigInt(Math.ceil(value / 10 ** step - 1e-9)) * 10n ** BigInt(scale);
}

/** `most`, or the four figures it starts with when those can go too: a button names exactly what it fills in, so it had better be short. */
function neatMost(most: bigint, goes: (amount: bigint) => boolean): bigint {
  const step = 10n ** BigInt(Math.max(0, String(most).length - 4));
  const neat = most / step * step;
  return goes(neat) ? neat : most;
}

/** The paid coin, and what of it may go. */
export type OrderFunds = Readonly<{
  pay: Readonly<{ symbol: string; decimals: number; price?: number | null }>;
  /** The paid coin is swapped into the quote coin first. */
  swapping: boolean;
  /** The wallet's balance of the paid coin and what of it can go after gas; null while read. */
  balance: bigint | null;
  spendable: bigint | null;
  /** The wallet's SUI, which pays what `walletGas` says. Null while read, or when the amount keeps the gas back. */
  sui: bigint | null;
  /** SUI the order holds for its keeper. */
  keeper: bigint;
  feeBps: number;
}>;

/**
 * The network fees the ticket names and keeps back, one figure for both: two transactions' for an order that swaps into
 * SUI first, since that swap pays its own out of what it brings. It is kept, not a ceiling: what such a swap does not use
 * goes into the order with the rest of what it brought, and what the order does not use stays in the wallet. The
 * keeper's gas comes on top.
 */
export const orderNetworkFee = (market: Pick<OrderMarket, "quoteType">, swapping: boolean) =>
  ORDER_NETWORK_FEE_ATOMS + (swapping && paysSui(market) ? SUI_FEE_RESERVE_ATOMS : 0n);

/** SUI the wallet itself must hold: the order's gas, or only the swap's own fee when the SUI that swap brings pays the order's. */
const walletGas = (market: OrderMarket, { swapping, keeper }: OrderFunds) => (swapping && paysSui(market) ? SUI_FEE_RESERVE_ATOMS : orderGas(keeper));

/** What a swap is about to leave in the wallet: one into SUI also pays its own network fee (`orderNetworkFee`). */
const arriving = (market: OrderMarket, brought: bigint) => brought - (orderNetworkFee(market, true) - ORDER_NETWORK_FEE_ATOMS);

/** What reaches a swapped order at the least: `swapFloor`, less the gas SUI proceeds also pay. */
function swappedFloor(market: OrderMarket, amount: bigint, funds: OrderFunds): bigint | null {
  const floor = swapFloor(amount, funds.pay, market, funds.feeBps);
  return floor === null ? null : swappedOrderAmount(market, arriving(market, floor), funds.keeper);
}

/** What an order that swaps first is expected to spend, in quote atoms: wallet prices less Blast's fee and the gas SUI proceeds pay. */
export function swappedSpend(market: OrderMarket, amount: bigint, funds: Pick<OrderFunds, "pay" | "keeper" | "feeBps">): bigint | null {
  const estimate = swapEstimate(amount, funds.pay, market);
  return estimate === null ? null : swappedOrderAmount(market, arriving(market, (estimate * BigInt(10_000 - funds.feeBps)) / 10_000n), funds.keeper);
}

/** The least of the paid coin that places a limit order, swap costs and gas included; null without a price. */
export function minimumPay(market: OrderMarket, side: OrderSide, funds: OrderFunds): bigint | null {
  const spentUsd = spentCoinUsd(market, side);
  if (market.quoteUsd === null || spentUsd === null) return null;
  if (!funds.swapping) return neatAtoms(MINIMUM_TARGET_USD / spentUsd, funds.pay.decimals);
  if (!funds.pay.price) return null;
  const gasUsd = paysSui(market) ? human(funds.keeper + orderNetworkFee(market, true), market.quoteDecimals) * market.quoteUsd : 0;
  const kept = 1 - (SWAP_SLIPPAGE_BPS + funds.feeBps) / 10_000;
  return neatAtoms((MINIMUM_TARGET_USD + gasUsd) / kept / funds.pay.price, funds.pay.decimals);
}

/** The least above `amount` that `places`, with room for the price to move; null when ten times as much would not. */
function leastPay(amount: bigint, decimals: number, places: (amount: bigint) => boolean): bigint | null {
  let [short, enough] = [amount, amount * 10n];
  if (!places(enough)) return null;
  while (enough - short > 1n) {
    const middle = (short + enough) / 2n;
    if (places(middle)) enough = middle;
    else short = middle;
  }
  return neatAtoms(human(enough, decimals) * 1.005, decimals);
}

/** The field a reason is about, by its id on the ticket. */
export type OrderField = "amount" | "coin" | "target" | "stop" | "expiry" | "count" | "every" | "limit" | "recipient";

/**
 * Why the order cannot go, as the words on its button (Jose, 2026-12-23): one reason at a time, the
 * first to fix, saying what to do. `wrong`: what was entered cannot go through, against something
 * still missing. `fix`: an amount one press fills in when that alone solves it; `reason` names it.
 */
export type OrderBlock = Readonly<{ reason: string; field: OrderField; wrong?: boolean; short?: true; fix?: bigint }>;

const missing = (field: OrderField, reason: string): OrderBlock => ({ reason, field });
const wrong = (field: OrderField, reason: string): OrderBlock => ({ reason, field, wrong: true });
/** The wallet holds too little of the coin that pays. */
const lacking = (reason: string): OrderBlock => ({ ...wrong("amount", reason), short: true });

/** Text that is no amount any transaction can carry, and what to do about it. Nothing yet, and "1." on the way to "1.5", are only missing. */
export function typedAmountBlock(text: string, typed: ParsedAmount, decimals: number): OrderBlock | null {
  if (typed.ok) return null;
  switch (typed.reason) {
    case "precision": return wrong("amount", `Use at most ${decimals} decimals`);
    case "overflow": return wrong("amount", "Enter a smaller amount");
    case "negative": return wrong("amount", "Enter an amount above zero");
    case "grouping": return wrong("amount", "Remove the comma from the amount");
    case "malformed": return wrong("amount", "Enter a plain number, like 12.5");
    case "unfinished": return missing("amount", "Finish the amount");
    default: return null;
  }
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

/** Ours, not Aftermath's, whose docs name no longest expiry: an order nobody remembers should not trade. */
export const LONGEST_SPAN_MS = 365 * 86_400_000;

/** Why a typed length of time cannot be used: `least` is the shortest one that can. */
function spanBlock(field: "expiry" | "every", ms: number, least: number, words: Readonly<{ name: string; missing: string }>): OrderBlock | null {
  if (Number.isNaN(ms)) return wrong(field, `${words.name} needs a whole number`);
  if (ms < least) return missing(field, words.missing);
  return ms > LONGEST_SPAN_MS ? wrong(field, "Set a year or less") : null;
}

/** Why a limit order cannot go, or null when it can. A swapped order is judged on the least its swap brings. */
export function limitBlock(market: OrderMarket, draft: LimitDraft, funds: OrderFunds): OrderBlock | null {
  const now = (typed: number) => capTexts(market.cap, typed)[0]!;
  if (draft.amount <= 0n) return missing("amount", "Enter an amount");
  if (draft.target === null) return missing("target", "Set a market cap");
  if (draft.side === "buy" && draft.target >= market.cap) return wrong("target", `Set a market cap below ${now(draft.target)}`);
  if (draft.side === "sell" && draft.target <= market.cap) return wrong("target", `Set a market cap above ${now(draft.target)}`);
  if (draft.stopOn && draft.stop === null) return missing("stop", "Set a stop loss");
  if (draft.stop !== null && draft.stop >= market.cap) return wrong("stop", `Set the stop loss below ${now(draft.stop)}`);
  return spanBlock("expiry", draft.expiryMs, 1, { name: "Expiry", missing: "Set when it expires" })
    ?? gasBlock(market, funds)
    ?? minimumBlock(market, draft, funds)
    ?? fundsBlock(draft.amount, funds, (amount) => (limitPlaces(market, draft.side, amount, funds) === false ? shortOfMinimum(market, draft.side, funds) : null));
}

/** Whether Aftermath takes a limit order that spends `amount`: $5 or more. Without a dollar rate only it can say. */
export function limitFunded(market: OrderMarket, side: OrderSide, amount: bigint): boolean {
  const usd = spendUsd(market, side, amount);
  return amount > 0n && (usd === null || usd >= LIMIT_MIN_USD);
}

/** Whether paying `amount` places a limit order, the swap's cost included; null when no price can say. */
function limitPlaces(market: OrderMarket, side: OrderSide, amount: bigint, funds: OrderFunds): boolean | null {
  const spent = funds.swapping ? swappedFloor(market, amount, funds) : amount;
  return spent === null ? null : limitFunded(market, side, spent);
}

/** The wallet cannot reach $5: for want of the coin, or because some of it stays for gas. */
function shortOfMinimum(market: OrderMarket, side: OrderSide, funds: OrderFunds): OrderBlock {
  const gas = funds.balance !== null && limitPlaces(market, side, funds.balance, funds) ? " and gas" : "";
  return lacking(`Not enough ${funds.pay.symbol} for the $${LIMIT_MIN_USD} minimum${gas}`);
}

/** Aftermath refuses a limit order under $5: the button offers that amount, or says the wallet is short of it. */
function minimumBlock(market: OrderMarket, draft: LimitDraft, funds: OrderFunds): OrderBlock | null {
  const { side } = draft;
  const enough = limitPlaces(market, side, draft.amount, funds);
  if (enough === null) return unpriced(funds);
  if (enough) return null;
  const least = minimumPay(market, side, funds);
  if (least === null || funds.spendable === null) return missing("amount", `Enter at least $${LIMIT_MIN_USD}`);
  return minimumOffer(least, funds, (amount) => limitPlaces(market, side, amount, funds) === true) ?? shortOfMinimum(market, side, funds);
}

/** One press for an amount that places the order. `least` sits a little above $5: a wallet between the two may still place with all it has. Null when it cannot. */
function minimumOffer(least: bigint, { pay, spendable }: OrderFunds, places: (amount: bigint) => boolean): OrderBlock | null {
  const offer = spendable !== null && least > spendable ? neatMost(spendable, places) : least;
  return places(offer) ? { reason: `Use ${exactAmount(offer, pay)} ($${LIMIT_MIN_USD} minimum)`, field: "amount", fix: offer } : null;
}

/** After a swap of `paid` that would have brought a limit order under $5. `places`: whether an amount would do at the price that swap was quoted. */
export function swapShortBlock(paid: bigint, funds: OrderFunds, places: (amount: bigint) => boolean): OrderBlock | null {
  const least = leastPay(paid, funds.pay.decimals, places);
  if (least === null) return null;
  return minimumOffer(least, funds, places) ?? lacking(`Not enough ${funds.pay.symbol} for the $${LIMIT_MIN_USD} minimum and gas`);
}

/** An amount to the last digit: the button fills in what it says. */
const exactAmount = (atoms: bigint, { symbol, decimals }: OrderFunds["pay"]) => `${atomsGrouped(atoms, decimals)}\u00a0${symbol}`;

const unpriced = ({ pay }: OrderFunds) => wrong("coin", `No price for ${pay.symbol}: pay with another coin`);

/** `without`: why what is left after gas cannot go either; then that is the reason, never a fix that leads to a second one. */
function fundsBlock(amount: bigint, { pay, balance, spendable }: OrderFunds, without: (spendable: bigint) => OrderBlock | null): OrderBlock | null {
  if (balance !== null && amount > balance) return lacking(`Not enough ${pay.symbol}`);
  if (spendable !== null && amount > spendable) {
    // Only SUI keeps something back: the keeper's gas and the network fee.
    if (spendable <= 0n) return lacking(`Not enough ${pay.symbol} for gas`);
    const most = neatMost(spendable, (amount) => without(amount) === null);
    return without(most) ?? { reason: `Use ${exactAmount(most, pay)}, keep the rest for gas`, field: "amount", fix: most };
  }
  return null;
}

/** Said before anything about the amount's size: no amount a button fills in would solve it. */
function gasBlock(market: OrderMarket, funds: OrderFunds): OrderBlock | null {
  const needed = walletGas(market, funds);
  return funds.sui !== null && needed > funds.sui ? wrong("amount", `You need ${amountWithSymbol(needed, 9, "SUI")} for gas`) : null;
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

/** What `amount` gets at a trigger, its target or its stop loss, in atoms of the coin it buys. */
export function limitReceive(market: OrderMarket, side: OrderSide, amount: bigint | null, cap: number | null): bigint | null {
  if (cap === null || amount === null || amount <= 0n) return null;
  const { pay, get } = legs(market, side);
  return atomsOf(human(amount, pay.decimals) * rateAt(market, side, cap), get.decimals);
}

export type DcaDraft = Readonly<{
  customRecipient?: string;
  side: OrderSide;
  amount: bigint;
  trades: number;
  everyMs: number;
  /** Buy: skip buys above this cap. Sell: skip sells below it. */
  limit: number | null;
  /** The limit as it was typed, when that was a percent from the cap now. */
  limitPercent?: string;
  /** The limit switch is on: a missing cap then blocks the order instead of dropping the bound. */
  limitOn?: boolean;
}>;

/** Why the wallet a DCA pays is no wallet: the shared words, their first sentence, which is what a button holds. */
export function recipientBlock(recipient: string): OrderBlock | null {
  if (!recipient) return missing("recipient", "Enter an address");
  const problem = payeeProblem(recipient);
  return problem === null ? null : wrong("recipient", problem.split(".")[0]!);
}

/** Why a DCA cannot go, or null when it can. */
export function dcaBlock(market: OrderMarket, draft: DcaDraft, funds: OrderFunds): OrderBlock | null {
  const now = (typed: number) => capTexts(market.cap, typed)[0]!;
  if (draft.amount <= 0n) return missing("amount", "Enter an amount");
  if (!Number.isInteger(draft.trades) || draft.trades < 2 || draft.trades > DCA_MAX_TRADES) return missing("count", `Set 2 to ${DCA_MAX_TRADES} ${draft.side}s`);
  const span = spanBlock("every", draft.everyMs, DCA_MIN_EVERY_MS, { name: `Time between ${draft.side}s`, missing: `Set how often to ${draft.side}` });
  if (span) return span;
  const recipient = draft.customRecipient === undefined ? null : recipientBlock(draft.customRecipient);
  if (recipient) return recipient;
  if (draft.limitOn && draft.limit === null) return missing("limit", "Set a market cap limit");
  if (draft.limit !== null && draft.side === "buy" && draft.limit <= market.cap) return wrong("limit", `Set the limit above ${now(draft.limit)}`);
  if (draft.limit !== null && draft.side === "sell" && draft.limit >= market.cap) return wrong("limit", `Set the limit below ${now(draft.limit)}`);
  // What a button fills in for want of gas splits evenly too, so its press is never followed by a second one.
  const { swapping, spendable } = funds;
  const splits = swapping || spendable === null || draft.amount <= spendable ? funds : { ...funds, spendable: evenSplit(spendable, draft.trades) };
  const blockOf = (amount: bigint) => dcaSizeBlock(market, { ...draft, amount }, funds) ?? splitBlock({ ...draft, amount }, funds);
  return gasBlock(market, funds) ?? dcaSizeBlock(market, draft, funds) ?? fundsBlock(draft.amount, splits, blockOf) ?? splitBlock(draft, funds);
}

/** The most of `amount` that `trades` equal trades spend: Aftermath's contract takes one figure for each of them. All of it for a count no DCA can have. */
export const evenSplit = (amount: bigint, trades: number): bigint => (trades >= 1 && trades <= DCA_MAX_TRADES ? amount - amount % BigInt(trades) : amount);

/** A total that does not split evenly would leave its rest out of the order, so one press makes it one that does. A swap is only estimated: what it brings is split once it is known, and under an atom a trade stays in the wallet. */
function splitBlock({ side, amount, trades }: DcaDraft, { pay, swapping }: OrderFunds): OrderBlock | null {
  const even = evenSplit(amount, trades);
  return swapping || even === amount ? null : { reason: `Use ${exactAmount(even, pay)} for ${trades} equal ${side}s`, field: "amount", fix: even };
}

/** Under this many atoms, a whole atom more or less moves a limit by over 1%: no floor can hold the cap that was typed. */
const LEAST_FLOOR_ATOMS = 100n;

/** The most one figure in Aftermath's contract holds. */
const U64_MAX = 2n ** 64n - 1n;

type Fraction = Readonly<{ top: bigint; bottom: bigint }>;

/** The limit against the cap now. A typed percent is taken as it was typed: its cap in dollars is already rounded, in the trader's favour or not. */
function limitShare(market: OrderMarket, { side, limit, limitPercent }: DcaDraft): Fraction | null {
  if (limit === null) return null;
  const percent = limitPercent === undefined ? null : exactNumber(Number(limitPercent));
  if (percent) {
    const now = 100n * 10n ** BigInt(percent.scale);
    return { top: side === "buy" ? now + percent.n : now - percent.n, bottom: now };
  }
  const [then, now] = [exactNumber(limit), exactNumber(market.cap)];
  return then && now ? { top: then.n * 10n ** BigInt(now.scale), bottom: now.n * 10n ** BigInt(then.scale) } : null;
}

/** What each atom spent must bring at the limit, in the bought coin's atoms: `rateAt` in whole numbers, for a float would lose atoms off a large trade. Null for no limit. */
function limitRate(market: OrderMarket, draft: DcaDraft): Fraction | null {
  const { pay, get } = legs(market, draft.side);
  const [price, share] = [exactNumber(market.quotePerToken), limitShare(market, draft)];
  if (!price || !share || price.n <= 0n || share.top <= 0n) return null;
  const quotePerCoin = { top: price.n * share.top, bottom: 10n ** BigInt(price.scale) * share.bottom };
  const [got, paid] = draft.side === "buy" ? [quotePerCoin.bottom, quotePerCoin.top] : [quotePerCoin.top, quotePerCoin.bottom];
  return { top: got * 10n ** BigInt(get.decimals), bottom: paid * 10n ** BigInt(pay.decimals) };
}

/** What each trade must get at the least, in the bought coin's atoms, rounded up so no trade ever goes past the limit; 0 for no limit. */
function dcaMinOut(market: OrderMarket, draft: DcaDraft, perTrade: bigint): bigint {
  const rate = limitRate(market, draft);
  return rate ? (perTrade * rate.top + rate.bottom - 1n) / rate.bottom : 0n;
}

/** Whether a DCA that spends `amount` gives every trade something to spend, and its limit a floor that holds it. */
export function dcaFunded(market: OrderMarket, draft: DcaDraft, amount: bigint): boolean {
  const perTrade = amount / BigInt(draft.trades);
  return perTrade > 0n && (draft.limit === null || dcaMinOut(market, draft, perTrade) >= LEAST_FLOOR_ATOMS);
}

/** The most a DCA can spend: past it, what each trade must get at the least no longer fits Aftermath's contract. */
export function dcaMost(market: OrderMarket, draft: DcaDraft): bigint {
  const rate = limitRate(market, draft);
  const most = rate ? (U64_MAX * rate.bottom / rate.top) * BigInt(draft.trades) : U64_MAX;
  return most < U64_MAX ? most : U64_MAX;
}

/** Ours: Aftermath names no minimum for a DCA. Placing one costs about half a cent, so smaller trades would lose a good part of themselves to gas. */
const DCA_TRADE_MIN_USD = 0.1;
const DCA_TRADE_MIN = `$${DCA_TRADE_MIN_USD.toFixed(2)}`;

/** Whether paying `amount` makes every trade worth its gas. Without a price nothing is claimed. */
function worthTrading(market: OrderMarket, { side, trades }: DcaDraft, amount: bigint, funds: OrderFunds): boolean {
  const spent = funds.swapping ? swappedSpend(market, amount, funds) : amount;
  const eachUsd = spent === null ? null : spendUsd(market, side, spent / BigInt(trades));
  return eachUsd === null || eachUsd >= DCA_TRADE_MIN_USD;
}

/** The wallet cannot make every trade worth its gas: for want of the coin, or because some of it stays for gas. Null when it can. */
function shortOfTrades(market: OrderMarket, draft: DcaDraft, funds: OrderFunds): OrderBlock | null {
  const { pay, balance, spendable } = funds;
  const enough = (amount: bigint) => amount > 0n && worthTrading(market, draft, amount, funds);
  if (spendable === null || enough(spendable)) return null;
  const gas = balance !== null && enough(balance) ? " and gas" : "";
  return lacking(`Not enough ${pay.symbol} for ${DCA_TRADE_MIN} a ${draft.side}${gas}`);
}

/** Every trade must be worth its gas, and a swap into SUI must bring more than the gas its proceeds also pay. */
function dcaSizeBlock(market: OrderMarket, draft: DcaDraft, funds: OrderFunds): OrderBlock | null {
  const { amount } = draft;
  const [least, expected] = funds.swapping ? [swappedFloor(market, amount, funds), swappedSpend(market, amount, funds)] : [amount, amount];
  // Another quote coin keeps all a swap brings, so without a price there is nothing to judge.
  if (least === null || expected === null) return paysSui(market) ? unpriced(funds) : null;
  if (funds.swapping && least <= 0n && paysSui(market)) return wrong("amount", `Enter more: ${amountWithSymbol(funds.keeper + orderNetworkFee(market, true), market.quoteDecimals, market.quoteSymbol)} goes to gas`);
  if (!dcaFunded(market, draft, least)) return wrong("amount", `Each ${draft.side} is too small`);
  if (!worthTrading(market, draft, amount, funds)) return shortOfTrades(market, draft, funds) ?? wrong("amount", `Each ${draft.side} needs at least ${DCA_TRADE_MIN}`);
  return expected > dcaMost(market, draft) ? wrong("amount", "Enter a smaller amount") : null;
}

export function dcaRequest(market: OrderMarket, draft: DcaDraft, walletAddress: string, fee: OrderFee | null): DcaOrderRequest {
  const { pay, get } = legs(market, draft.side);
  const perTrade = draft.amount / BigInt(draft.trades);
  // Aftermath's strategy bounds are the least and most each trade may get, in the bought coin's atoms (0 for no bound).
  const minOut = dcaMinOut(market, draft, perTrade);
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
    ...(minOut > 0n ? { strategy: { minPrice: minOut, maxPrice: U64_MAX } } : {}),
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

/** After "every": "hour", "4 hours". */
export const everySpan = (ms: number) => spanText(ms).replace(/^1 /, "");

/** "34m", "5h", "6d": time left, rounded down, for a row. */
export function shortSpan(ms: number): string {
  if (ms < 3_600_000) return `${Math.max(1, Math.floor(ms / 60_000))}m`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`;
  return `${Math.floor(ms / 86_400_000)}d`;
}
