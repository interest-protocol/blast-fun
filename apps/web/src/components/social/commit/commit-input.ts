import { BLAST_TRADE_FEE_ESTIMATE_RATE } from "@blast/core/lib/blast-trade-fee.ts";
import { commitOffLine } from "@blast/core/web/contracts/commit.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS } from "@blast/core/web/contracts/trades.ts";
import { atomsText, atomsValue } from "@blast/core/web/format.ts";
import { capLabel, commitRefusal, minimumLabel, payBalance, toAtoms, USED_ALLOCATION_MESSAGE, walletRoom, type CommitInput, type CommitRefusal } from "@blast/core/modules/social/commit/quote.ts";

import { maxWithdrawAtoms, walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { mostRoutable, payAtoms, routeCandidates, type PayNeed, type RouteCandidate } from "../coins/pay-route";
import type { CommitFacts } from "./commit-kit";
import { commitQuoteUsd } from "./commit-view";
import { payWithOf, saleQuoteCoin } from "./commit-payment";
import { checkingLast } from "../trade/trade-settlement";

/** What a buy says, wherever it was pressed, while a lost answer is looked for on Sui. */
export const CHECKING_LAST_BUY = checkingLast("buy");
/** More people are buying than Blast can take at this moment. */
export const WAITING_IN_LINE = "Nothing was sent. Trying again";

export const HOLD_VALUE_UNKNOWN = "This sale’s coin has no dollar price, so the hold can’t check what it commits. Use the commit window to see the route.";
export const HOLD_COIN_PRICE_OFF = "This coin’s price looks off, so the hold wouldn’t commit what you asked. Use the commit window to see the route.";

/**
 * The route's costs a hold knows before the router answers, for ranking the
 * coins that could cover it: the slippage it seals and Blast's fee (the
 * browser's estimate). The router's own answer sizes the swap.
 */
export const HOLD_ROUTE_BUFFER_BPS = SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS + BLAST_TRADE_FEE_ESTIMATE_RATE.bps;

const withAtoms = (coin: WalletCoinView, atoms: bigint): WalletCoinView => ({ ...coin, atoms, amount: atomsValue(atoms, coin.decimals) ?? 0 });
const usdOf = (price: number | null | undefined) => (price != null && Number.isFinite(price) && price > 0 ? price : null);

/** The sale's own coin as a hold pays it: `coin.atoms` is what it can spend, `usd` its dollar rate (null without one). */
export type HeldQuote = Readonly<{ coin: WalletCoinView; usd: number | null }>;

/**
 * The sale's quote coin for a hold: its exact balance (`exact`, else the
 * quote read's), less the SUI fee reserve when the wallet pays its own fees,
 * at the sale's dollar rate, else the payment metadata's, else the wallet's.
 */
export function heldQuoteCoin(facts: CommitFacts, exact?: bigint, metadata?: WalletCoinView): HeldQuote | null {
  const sale = facts.sale;
  if (sale === null) return null;
  const quote = saleQuoteCoin(sale, walletCoinViews(facts.wallet));
  const atoms = exact ?? toAtoms(payBalance({ viewer: facts.viewer, payWith: sale.quoteCoin }).coin, quote.decimals);
  const spendable = facts.wallet ? maxWithdrawAtoms(withAtoms(quote, atoms), facts.wallet.fee) : atoms;
  return { coin: withAtoms(quote, spendable), usd: usdOf(commitQuoteUsd(sale, facts.viewer) ?? metadata?.price ?? quote.price) };
}

export type HeldPayPlan =
  /** The sale's own coin covers it: pay `atoms` of it. */
  | Readonly<{ pay: "direct"; coin: WalletCoinView; atoms: bigint }>
  /** `need` must land in the sale's coin; every single coin that covers it, in the order to try (`routeCandidates`). */
  | Readonly<{ pay: "routed"; need: PayNeed; routes: readonly RouteCandidate[] }>
  /** No single coin covers `need`; `most` is the largest one, for the refusal. */
  | Readonly<{ pay: "none"; need: PayNeed; most: Readonly<{ usd: number; symbol: string }> | null }>
  /**
   * A coin covers it, but the wallet's room in the sale is too tight for a swap: an exact-out
   * route lands a little over its need (`exactOutAsk`), which the cap would refuse.
   * `limitUsd` is the wallet's limit in dollars, for the words.
   */
  | Readonly<{ pay: "overCap"; limitUsd: number }>
  /** The sale's coin is short and the wallet's other coins are not read yet. */
  | Readonly<{ pay: "unread" }>
  /** The sale's coin is short and has no dollar rate, so no swap into it can be sized or checked. */
  | Readonly<{ pay: "unvalued" }>;

/**
 * How a hold pays `amountUsd` (R3-13; owner rule: route from any coin to the
 * coin the sale needs): the sale's own coin when it covers it; otherwise one
 * wallet coin swapped into it in the same transaction, sized so the whole
 * amount lands. Coins are never combined. `walletCoins` undefined: not read yet.
 * `nowMs` reads the wallet's cap as the sale has it then.
 */
export function heldPayPlan(facts: CommitFacts, amountUsd: number, quote: HeldQuote, walletCoins: readonly WalletCoinView[] | undefined, nowMs: number = Date.now()): HeldPayPlan {
  const direct = payAtoms(amountUsd, quote.usd, quote.coin.decimals);
  if (direct !== null && direct <= quote.coin.atoms) return { pay: "direct", coin: quote.coin, atoms: direct };
  const rate = facts.sale === null ? null : commitQuoteUsd(facts.sale, facts.viewer);
  const atoms = payAtoms(amountUsd, rate, quote.coin.decimals);
  if (atoms === null || rate === null || facts.sale === null) return { pay: "unvalued" };
  if (walletCoins === undefined) return { pay: "unread" };
  const need: PayNeed = { coinType: quote.coin.coinType, symbol: facts.sale.quoteCoin, decimals: quote.coin.decimals, atoms, usd: amountUsd };
  const routes = routeCandidates(walletCoins, need, HOLD_ROUTE_BUFFER_BPS);
  if (routes.length > 0) {
    const room = walletRoom(facts.sale, facts.viewer, nowMs);
    if (room !== null && overLands(atoms) > toAtoms(room, quote.coin.decimals)) return { pay: "overCap", limitUsd: (room + facts.viewer.committed) * rate };
    return { pay: "routed", need, routes };
  }
  const routed = mostRoutable(walletCoins, need.coinType, HOLD_ROUTE_BUFFER_BPS);
  // Floored to cents like the routed figure, so "Most" never rounds up to the amount asked.
  const own = quote.usd === null ? 0 : Math.floor(quote.coin.amount * quote.usd * 100) / 100;
  return { pay: "none", need, most: own > (routed?.usd ?? 0) ? { usd: own, symbol: need.symbol } : routed };
}

/** The most an exact-out route may land for `need`: its 10 bps of re-route drift and a couple of atoms over. */
const overLands = (need: bigint) => (need * 1_001n + 999n) / 1_000n + 2n;

/** The release's words for `overCap`. */
export function holdOverCapText(limitUsd: number): string {
  const limit = `$${limitUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `A swap lands slightly over this sale’s ${limit} wallet limit. Hold for less or use the commit window. Nothing was sent.`;
}

/**
 * The ladder's bound: the highest rung one coin covers, by the release's own
 * check. Null while it cannot say: the sale's coin is short of a rung and the
 * wallet's other coins are unread, or the sale's coin has no dollar rate.
 */
export function heldLadderUsd(facts: CommitFacts, quote: HeldQuote | null, walletCoins: readonly WalletCoinView[] | undefined, rungs: readonly number[], nowMs: number = Date.now()): number | null {
  if (quote === null) return null;
  let reach = 0;
  for (const rung of rungs) {
    const { pay } = heldPayPlan(facts, rung, quote, walletCoins, nowMs);
    if (pay === "unread" || pay === "unvalued") return null;
    if (pay === "none" || pay === "overCap") break;
    reach = rung;
  }
  return reach;
}

/** A hold's commitment as the shared rules read it, with no why: `atoms` of the sale's own coin. */
export function heldDirectInput(facts: CommitFacts, quote: HeldQuote, atoms: bigint | null, nowMs: number): CommitInput {
  const sale = facts.sale!;
  return {
    sale,
    viewer: { ...facts.viewer, quoteCoin: sale.quoteCoin, quoteBalance: quote.coin.amount, quoteUsd: quote.usd },
    payWith: sale.quoteCoin,
    typed: atoms !== null && atoms > 0n ? atomsText(atoms, quote.coin.decimals) : "",
    why: "",
    whyError: null,
    blockers: facts.blockers,
    nowMs,
  };
}

/** A hold's commitment paid with another coin, at its estimated size until the router answers, swapped into the sale's coin in the same transaction. */
export function heldRoutedInput(facts: CommitFacts, route: RouteCandidate, nowMs: number): CommitInput {
  const sale = facts.sale!;
  return { sale, viewer: facts.viewer, payWith: payWithOf(sale, route.coin), typed: atomsText(route.estimateAtoms, route.coin.decimals), why: "", whyError: null, blockers: facts.blockers, nowMs };
}

/**
 * The sale's own refusal for a hold of `amountUsd`, whichever coin pays:
 * blasting off, closed, the allowlist, a used allocation and, when the sale's
 * coin has a dollar rate, the minimum and the cap. Null when only the balance
 * is short, which another coin can fix.
 */
export function heldSaleRefusal(facts: CommitFacts, amountUsd: number, quote: HeldQuote, nowMs: number): string | null {
  const input = heldDirectInput(facts, quote, payAtoms(amountUsd, quote.usd, quote.coin.decimals), nowMs);
  const refusal = commitRefusal(input);
  if (refusal === null || refusal === "insufficient" || (refusal === "empty" && input.typed === "")) return null;
  return refusal === "blocked" ? commitOffLine(input.blockers) : commitErrorText(refusal, input);
}

/**
 * The refusal found when the quote is read again at the press, in the gate's
 * words (OA-23 `bxFail`), verbatim. Nothing is sent.
 */
export function commitErrorText(refusal: CommitRefusal | "unreadable", input: CommitInput | null): string {
  if (input === null) return "That didn’t go through";
  switch (refusal) {
    case "closed":
      return `${input.sale.name} isn't taking commitments`;
    case "full":
      return `${input.sale.name} is full`;
    case "min":
    case "empty": {
      const minimum = minimumLabel(input);
      return minimum === null ? "That didn’t go through" : `The minimum is ${minimum}`;
    }
    case "allocation_used":
      return USED_ALLOCATION_MESSAGE;
    case "cap": {
      const cap = capLabel(input);
      return cap === null ? "That didn’t go through" : `The most one wallet can put in is ${cap}`;
    }
    case "insufficient":
      return "Not enough to cover it";
    default:
      return "That didn’t go through";
  }
}
