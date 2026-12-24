/*
 * The Swap dialog on a coin still on its bonding curve, as plain functions: which side trades on the
 * curve, which launch it is, the pair with the curve's quote coin, and the button and line words over
 * the curve controller's state (the same `controllers.buy` / `controllers.sell` quick buy drives).
 */
import { normalizeStructTag } from "@mysten/sui/utils";

import { atomsGrouped, NO_VALUE } from "@blast/core/web/format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { amountBlock, type AmountRefusal } from "#web/components/launchpad/trade/amount.ts";
import { NO_PRICE, NOT_TRADING, tokenAmountAtoms, type TradeAmount, type TradeBlock } from "../../trade/trade-ticket.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import type { WalletCoinView } from "../../coins/coin-model.ts";
import { tradableCoinView, usdText } from "../../coins/swap-model.ts";
import type { QuoteAsset } from "#web/components/launchpad/trade/quote-asset.ts";
import type { QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import type { LastTrade } from "#web/components/launchpad/trade/use-open-trade.ts";
import { checkingLast, formNotice, lastMayLand } from "../../trade/trade-settlement.ts";
import { isBaseCoin, OPEN_AMOUNT, suiCoin, tradedCoin, usdcCoin, type ControlsState, type SwapOpen, type SwapPair } from "./swap-dialog-model.ts";

export type CurveDirection = "buy" | "sell";

/**
 * The side that may be on a curve: the coin the pair is about. A curve's own pair coin can be any coin, so a pair of two
 * coins asks for the one bought. Presale coins use the aggregator.
 */
export function curveCandidate(pair: SwapPair): Readonly<{ direction: CurveDirection; coin: WalletCoinView }> | null {
  const { coin, side: direction } = tradedCoin(pair);
  return isBaseCoin(coin.coinType) || coin.presale !== null ? null : { direction, coin };
}

/** The opener can name the launch for its coin. Picks use the shared market summary to resolve their route. */
export function givenLaunchId(open: SwapOpen, coinType: string): string | null {
  const named = [open.to, open.from].find((coin): coin is SocialTradeCoin => coin !== undefined && sameType(coin.coin_type, coinType));
  return named?.presale_id === null ? named.launch_id ?? null : null;
}

export type CurveRoute =
  | Readonly<{ kind: "swap" }>
  /** The launch is being looked up: nothing to quote yet. */
  | Readonly<{ kind: "pending" }>
  /** Its curve is paid in a coin the wallet does not hold. The coin's own page takes SUI for it. */
  | Readonly<{ kind: "page"; coin: WalletCoinView }>
  | Readonly<{ kind: "curve"; launchId: string; direction: CurveDirection; coin: WalletCoinView }>;

type CurveSelection = Readonly<{ coinType: string; launchId: string | null }>;

/** A fresh summary wins. After explicit Retry, a failed summary can send a known launch to the chain. */
export function resolvedCurveLaunch(
  result: Readonly<{ status: "pending" | "error" | "success"; data: string | null | undefined }>,
  retrying: boolean, knownLaunch: string | null,
): string | null {
  if (result.status === "success") return result.data ?? null;
  if (result.status === "error" && retrying) return result.data ?? knownLaunch;
  return null;
}

/** Keep the resolved route as long as this coin stays selected, even if it leaves a live lane. */
export function keepCurveSelection(
  previous: CurveSelection | null,
  coinType: string | null,
  knownLaunch: string | null,
  lookup: Readonly<{ pending: boolean; launchId: string | null }>,
): CurveSelection | null {
  if (coinType === null) return null;
  if (previous?.coinType === coinType) return previous;
  if (knownLaunch !== null) return { coinType, launchId: knownLaunch };
  return lookup.pending ? null : { coinType, launchId: lookup.launchId };
}

/** A launch stays on its curve until the chain confirms migration. */
export function curveRoute(input: Readonly<{
  candidate: ReturnType<typeof curveCandidate>;
  enabled: boolean;
  selection: CurveSelection | null;
  migrated: ReadonlySet<string>;
  /** The coins whose curve was read and is paid in a coin the wallet does not hold. */
  otherQuote: ReadonlySet<string>;
}>): CurveRoute {
  const { candidate, selection } = input;
  if (candidate === null || !input.enabled || input.migrated.has(candidate.coin.coinType)) return { kind: "swap" };
  if (candidate.direction === "buy" && input.otherQuote.has(candidate.coin.coinType)) return { kind: "page", coin: candidate.coin };
  if (selection === null) return { kind: "pending" };
  if (selection.launchId === null) return { kind: "swap" };
  return { kind: "curve", launchId: selection.launchId, direction: candidate.direction, coin: candidate.coin };
}

/** Whether a buyer can pay a curve's pair coin here: SUI and USDC always (an empty wallet is told so), any other only once it is held. */
export function canPayQuote(quoteType: string, held: readonly WalletCoinView[]): boolean {
  if (sameType(quoteType, SUI_COIN_TYPE) || sameType(quoteType, USDC_COIN_TYPE)) return true;
  return held.some((coin) => coin.atoms > 0n && sameType(coin.coinType, quoteType));
}

/** A curve's pair coin as the form shows it, with what the wallet holds of it: SUI or USDC as the coin list names them, any other as its curve's read does. */
export function quoteCoinOf(quote: QuoteAsset, held: readonly WalletCoinView[]): WalletCoinView {
  const mine = held.find((coin) => sameType(coin.coinType, quote.coinType));
  if (mine) return mine;
  if (sameType(quote.coinType, SUI_COIN_TYPE)) return suiCoin();
  if (sameType(quote.coinType, USDC_COIN_TYPE)) return usdcCoin();
  return tradableCoinView({ coin_type: quote.coinType, symbol: quote.symbol, name: quote.symbol, decimals: quote.decimals, icon_url: quote.iconUrl, usd_price: null, presale_id: null });
}

/** Curve quotes and execution must use the exact coin types displayed by the form. */
export function curvePairMatchesQuote(pair: SwapPair, direction: CurveDirection, quoteType: string, curveType: string): boolean {
  if (pair.get === null) return false;
  const quote = direction === "buy" ? pair.pay : pair.get;
  const asset = direction === "buy" ? pair.get : pair.pay;
  return sameType(quote.coinType, quoteType) && sameType(asset.coinType, curveType);
}

/**
 * The pair with the curve coin's other side set to its quote coin: the curve takes only its own
 * quote, so a dialog opened paying USDC on a SUI curve pays SUI. A quote other than SUI and USDC also
 * marks which of the two coins is on the curve. Null when the pair already fits.
 */
export function withQuoteCoin(pair: SwapPair, direction: CurveDirection, quote: WalletCoinView): SwapPair | null {
  const [other, traded] = direction === "buy" ? [pair.pay, pair.get] : [pair.get, pair.pay];
  const onCurve = isBaseCoin(quote.coinType) ? pair.onCurve : traded?.coinType;
  if (other !== null && sameType(other.coinType, quote.coinType) && pair.onCurve === onCurve) return null;
  const mark = onCurve === undefined ? {} : { onCurve };
  return { ...pair, ...mark, [direction === "buy" ? "pay" : "get"]: quote };
}

/** The amount a switched pay side opens with: the board's 10 SUI for a buy paying SUI, else empty. */
export function switchedAmount(pair: SwapPair, direction: CurveDirection): string {
  return direction === "buy" && pair.pay.coinType === SUI_COIN_TYPE ? OPEN_AMOUNT : "";
}

/** What the curve trades: every atom of a Max, whose field shows fewer digits, also one picked before the curve was read; otherwise what is typed. */
export function curveAmount(field: TradeAmount, pay: Readonly<{ atoms: bigint; decimals: number }>): string {
  const atoms = field.mode === "typed" ? null : tokenAmountAtoms(field, pay);
  return atoms === null ? field.typed : atomsGrouped(atoms, pay.decimals);
}

/** Every digit of what goes in, when its field shows fewer than the curve trades (a Max); null when the field says it all. A buy that fills the curve gets part of it back, so it is sent, not paid. */
export function curvePays(field: TradeAmount, amount: string, direction: CurveDirection, symbol: string): QuoteRows["pays"] {
  return field.mode === "typed" || amount === field.typed ? null : { label: direction === "buy" ? "You send" : "You sell", exact: `${amount} ${symbol}` };
}

/** `≈ $12.34` for `atoms` of a coin at `rate` USD per whole coin; nothing without a rate (Home never draws a dash). */
export function curveUsd(atoms: bigint | null, decimals: number, rate: string | null): string {
  if (atoms === null || rate === null || !Number.isFinite(Number(rate))) return "";
  const usd = (Number(atoms) / 10 ** decimals) * Number(rate);
  const text = usdText(usd.toFixed(6));
  return text === NO_VALUE ? "" : `≈ ${text}`;
}

/** The curve's figures for the typed amount: what you get and the fewest you accept (atoms), from the last curve read. */
export type CurveEstimate = Readonly<{ out: bigint; min: bigint; outText: string }>;

export type CurveControlsInput = Readonly<{
  pair: SwapPair;
  direction: CurveDirection;
  signedIn: boolean;
  /** Why the curve refuses the typed amount. */
  refusal: AmountRefusal | null;
  amountAtoms: bigint | null;
  /** The pay coin's balance, null while unknown. */
  balance: bigint | null;
  /** The session, its wallet or that balance is still being read: a press would be for a wallet nobody knows yet. */
  walletPending: boolean;
  curve: Readonly<{ status: "reading" | "unavailable" | "mismatch" }> | Readonly<{ status: "ok"; live: boolean }>;
  estimate: CurveEstimate | null;
  /** The curve, read and settled, gives no price for this amount. */
  unpriced: boolean;
  state: ActionState<unknown>;
  /** The wallet's last trade of this coin, while its end is not known. */
  lastTrade: LastTrade | null;
  /** The curve stopped the last press before signing, because its price had moved; the figures are the new ones. */
  moved: boolean;
  /** What the trade gives and costs (`curveQuoteRows`). */
  rows: QuoteRows;
}>;

const BUSY: ReadonlySet<string> = new Set(["choosing-signer", "connecting", "preflighting", "signing", "reconciling", "review"]);

/** The curve controller's state as the dialog's `actionView` reads the swap controller's. */
export function curveControls(input: CurveControlsInput): ControlsState & Readonly<{ locked: boolean; out: Readonly<{ text: string; muted: boolean }> }> {
  const { state, estimate } = input;
  const successful = state.phase === "succeeded";
  const checking = state.phase === "ambiguous" ? input.direction : input.lastTrade?.now === "checking" ? input.lastTrade.side : null;
  const problem = curveError(input);
  const mayLand = problem === null && state.phase === "editing" && input.lastTrade?.now === "unsure" ? lastMayLand(input.lastTrade.side) : null;
  const pending = checking !== null;
  const busy = BUSY.has(state.phase);
  const locked = busy || successful || pending;
  const cta = { ...curveButton(input, !locked), busy };
  const priceChanged = input.moved && cta.enabled;
  return {
    cta,
    successful,
    pending,
    checking: checking && checkingLast(checking),
    waiting: false,
    review: priceChanged ? { verb: `Price changed. Confirm ${input.direction}`, priceChanged } : null,
    // The new price is on the button and in the rows, so what stopped the press has nothing left to say.
    quoteError: priceChanged ? null : problem ?? mayLand,
    cancelled: state.phase === "rejected" || mayLand !== null,
    rows: { ...input.rows, priceChanged },
    reading: input.curve.status === "reading",
    locked,
    out: estimate === null ? { text: "", muted: true } : { text: estimate.outText, muted: false },
  };
}

function curveButton(input: CurveControlsInput, idle: boolean): Omit<ControlsState["cta"], "busy"> {
  const { pair, walletPending, curve, estimate } = input;
  const block = curveBlock(input);
  const trades = input.signedIn || walletPending || block === NOT_TRADING;
  return {
    label: input.direction === "buy" ? `Buy ${pair.get?.symbol ?? ""}` : `Sell ${pair.pay.symbol}`,
    enabled: idle && !walletPending && block === undefined && curve.status === "ok" && estimate !== null,
    action: trades ? "trade" : "sign-in",
    ...(block ? { block } : {}),
  };
}

/** Why the button is off before anything is sent: a closed curve, the amount, the balance, or no price. */
function curveBlock({ refusal, amountAtoms, balance, walletPending, pair, curve, unpriced }: CurveControlsInput): TradeBlock | undefined {
  // Signing in or another amount does not open a closed curve.
  if (curve.status === "ok" && !curve.live) return NOT_TRADING;
  if (walletPending) return undefined;
  if (refusal !== null) return amountBlock(refusal);
  if (amountAtoms !== null && balance !== null && amountAtoms > balance) return { reason: `Not enough ${pair.pay.symbol}`, tone: "wrong", field: "pay", short: true };
  return unpriced ? NO_PRICE : undefined;
}

/** What went wrong, said once: the curve read, or the press's refusal or failure. */
function curveError({ curve, state, lastTrade }: CurveControlsInput): string | null {
  if (curve.status === "mismatch") return diagnosticMessage("This launch belongs to another coin.", { code: "trade_coin_mismatch" });
  if (curve.status === "unavailable") return diagnosticMessage("The launch could not be read from Sui.", { code: "service_unavailable" });
  switch (state.phase) {
    case "failed":
    case "rejected": return state.message;
    case "blocked": return state.block.message;
    case "editing": return formNotice(state.notice, lastTrade);
    default: return null;
  }
}

/** The launch asset must match before it can determine a route or change the pair. */
export function curveAssetMatches(coinType: string, launchCoinType: string): boolean {
  return sameType(coinType, launchCoinType);
}

function sameType(a: string, b: string): boolean {
  try {
    return normalizeStructTag(a) === normalizeStructTag(b);
  } catch {
    return false;
  }
}
