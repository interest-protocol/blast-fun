import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import type { SocialTradeQuote, SocialTradeQuoteRequest, TradeFeeRequired } from "@blast/core/web/contracts/trades.ts";

import type { Place } from "#web/components/launchpad/trade/open-trade.ts";

import type { TradePhase } from "../trades/trade-flow";
import type { BatchDependencies } from "./batch-send";
import type { TradeRouteFinder } from "./trade-estimate";
import type { TradeQuoteAnswer } from "./trade-quotes";
import type { TradeWord } from "./trade-settlement";

/**
 * The shell's one trade module (R3-31's execution, R3-30's quote), offered to
 * every surface that trades — Blast mode's composer (R3-55), the coins
 * sheet's swap (R3-33), the sale page's bar (R3-34), the dock's `Sell` (R3-58)
 * — as the commit dialog's host offers its kit to the commit surfaces
 * (`commit/commit-kit.ts`). Provided by `useTradeHost` (`TradeHost.tsx`)
 * through `FeedOverlays.tradeKit`, read with `useTradeKit()`.
 *
 * There is one trade path: `send` is `runTrade` (`trades/trade-flow.ts`) with
 * the Blast wallet's signer — Privy's embedded key or a wallet session's
 * Slush, both sponsored by Blast — and it toasts, sounds and moves the balances itself, so a
 * surface only renders. Nothing here quotes a number: the quote is the
 * route's, and `send` submits the quote's own `amount_in` and `min_out`, so the
 * fill is checked against the quote the person saw.
 */

/** A coin as a trade's words name it: its symbol, and the places its atoms carry. */
export type TradeCoin = Readonly<{ symbol: string; decimals: number; iconUrl?: string | null }>;

export type TradeCoins = Readonly<{ in: TradeCoin; out: TradeCoin }>;

export type TradeSendInput = Readonly<{
  /** An offered quote (`quote_id` set and not expired): what is executed, exactly. */
  quote: SocialTradeQuote;
  coins: TradeCoins;
  /** The signer whose exact input balance the form checked. */
  walletAddress?: string;
  /** The most the person agreed to pay from the wallet's SUI for the network fee (`tradeMaxFee` of `fee_required`). */
  maxFeeMist?: string | null;
  /** The surface's own key for this trade (the coins sheet keeps one per quote, so a second press is the same trade); a fresh one by default. */
  idempotencyKey?: string;
  onPhase?: (phase: TradePhase) => void;
  /** Whether the account that requested the trade still authorizes submission. */
  canSubmit?: () => boolean;
  /** How the form looked for a trade it could repeat, in its own words, and those the person was asked about first (`refuseRepeat`). */
  asked?: TradeAsked;
}>;

export type TradeAsked = Readonly<{ coin: string; side: "buy" | "sell"; word: TradeWord; beside: readonly string[] }>;

export type TradeSettlement = "confirmed" | "failed" | "pending";
/** `gone`: its time is over and Sui does not know it, so nobody can say more. */
export type TradeLook = TradeSettlement | "gone";

export type TradeSendResult =
  /** Filled: the toast is up; `title` is its words, for the surface's live region. */
  | Readonly<{ status: "traded"; title: string; digest: string | null; /** What came in, in atoms, once the chain said so. */ filled?: string | null }>
  /** Sent, and the chain does not show it yet: the forms of its coin tell of it until it settles (`open-trade.ts`). */
  | Readonly<{ status: "pending"; title: string; digest: string | null }>
  /** Blast will not pay this fee today: show the most it can cost, and send again with it as `maxFeeMist`. Nothing was recorded. */
  | TradeFeeRequired
  /** Nothing filled. `code` is the published one (`insufficient_balance`, `price_moved`, …) or null. */
  | Readonly<{ status: "refused"; code: string | null; message: string }>;

export type TradeKit = Readonly<{
  signedIn: boolean;
  /** The shell's sign-in sheet. */
  signIn: () => void;
  /** One quote (`POST /api/social/trades/quote`). A visitor's is shown, never offered. `signal` stops one nobody wants any more. */
  quote: (request: SocialTradeQuoteRequest, signal?: AbortSignal) => Promise<TradeQuoteAnswer>;
  /** Cetus's aggregator asked from the browser, for the estimate shown while typing (`trade-estimate.ts`); absent in tests, where the estimate is `quote`'s, shown only. */
  route?: TradeRouteFinder;
  /** The Blast wallet (`GET /api/social/me/wallet`), shared for a few seconds; null for a visitor or a failed read. */
  wallet: () => Promise<SocialWallet | null>;
  /** One trade, through the one trade path. Every end but `traded` and `pending`, a throw included, means that nothing is on its way. */
  send: (input: TradeSendInput) => Promise<TradeSendResult>;
  /** Looks for the open trades a form of the coin tells of, until they end or the viewer leaves. */
  look: (place: Place) => void;
  /** What sends many trades as one transaction (`batch-send.ts`), for the account signed in now, or why it may not. */
  batch: () => Promise<BatchDependencies | Readonly<{ refused: string }>>;
}>;
