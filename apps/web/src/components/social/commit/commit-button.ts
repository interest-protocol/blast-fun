import type { MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { groupedExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { capLabel, minimumLabel, type CommitInput, type CommitRefusal } from "@blast/core/modules/social/commit/quote.ts";

import type { WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { BALANCE_FAILED, type TradeBlock } from "../trade/trade-ticket.ts";
import type { PaymentStatus } from "./payment-status";

export const BUY_VERB = "Buy allocation";

export type CommitButton = Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress" | "buys" | "asPressed" | "terms">;

export type CommitButtonState = Readonly<{
  session: Readonly<{ signedIn: boolean; sessionPending?: boolean }>;
  /** Off while the dialog around the form is closed. */
  active: boolean;
  /** The step under way: "Confirm in your wallet". */
  working: string | null;
  input: CommitInput;
  refusal: CommitRefusal;
  /** Why what is typed is no amount of the coin it pays with. */
  problem?: TradeBlock | null;
  /** The sale and what the viewer brings to it are read again, after `readAgain`. */
  readingAgain?: boolean;
  /** What leaves the wallet, in the coin it pays with. Null before an amount. */
  pays: Exact | null;
  /** The swap into the sale's coin; null when the wallet pays with that coin. */
  route: PaymentStatus | null;
  paySymbol: string;
  balance: WalletCoinBalance;
  /** More than the wallet can spend, by its own fresh balance. */
  short: boolean;
}>;

export type CommitButtonPaths = Readonly<Record<"signIn" | "commit" | "deposit" | "refreshQuote" | "focusAmount" | "pickCoin" | "openMessage" | "readAgain", () => void>>;

/** The presale form's main button: why it cannot commit yet and where a press leads, or the commitment itself. */
export function commitButton(state: CommitButtonState, paths: CommitButtonPaths): CommitButton {
  const { session, working, refusal } = state;
  const member = session.signedIn && !session.sessionPending;
  const base: CommitButton = { verb: member ? commitVerb(state) : "Sign in", onPress: member ? paths.commit : paths.signIn, buys: member, working };
  if (!state.active) return { ...base, waiting: true };
  if (session.sessionPending) return { ...base, waiting: "Restoring your session" };
  if (!session.signedIn) return base;
  const held = closedBlock(state, paths) ?? typedBlock(state, paths) ?? routeBlock(state, paths);
  if (held) return { ...base, ...held };
  const wrong = amountBlock(state, paths);
  if (wrong) return { ...base, block: wrong };
  if (state.balance.status === "loading") return { ...base, waiting: "Checking your balance" };
  if (state.balance.status === "unavailable") {
    const { retry } = state.balance;
    return { ...base, block: retry ? { reason: BALANCE_FAILED, fix: retry } : { reason: "Balance didn’t load", tone: "wrong" } };
  }
  if (refusal === "insufficient" || state.short) return { ...base, block: { reason: `Add ${state.input.payWith}`, fix: paths.deposit } };
  return base;
}

/** "Buy allocation · 50 SUI": what the press pays, in the coin it pays with, to its last digit. */
function commitVerb({ pays, paySymbol }: CommitButtonState): string {
  if (pays === null || pays.n === 0n) return BUY_VERB;
  const figure = groupedExact(pays, pays.scale);
  if (paySymbol !== "USDC") return `${BUY_VERB} · ${figure} ${paySymbol}`;
  // Dollars show no cents, or at least two digits of them: $100, $12.50.
  const cents = figure.split(".")[1];
  return `${BUY_VERB} · $${cents?.length === 1 ? `${figure}0` : figure}`;
}

type Hold = Pick<CommitButton, "block" | "waiting" | "working">;

/** What nothing in the form changes: the sale, its allowlist, the wallet's limit. */
function closedBlock(state: CommitButtonState, paths: CommitButtonPaths): Hold | null {
  switch (state.refusal) {
    case "blocked":
      return offBlock(state, paths);
    case "closed":
      return { block: { reason: "Not taking commitments now" } };
    case "full":
      return { block: { reason: "Raise is full" } };
    case "allowlist":
      return { block: { reason: "You’re not on the allowlist" } };
    case "allocation_used":
      return { block: { reason: "Wallet limit reached" } };
    default:
      return null;
  }
}

function offBlock({ input: { blockers }, readingAgain }: CommitButtonState, { readAgain }: CommitButtonPaths): Hold {
  if (blockers.includes("presale_not_deployed")) return { block: { reason: "Not open yet" } };
  if (blockers.includes("wallet_missing")) return { working: "Setting up your wallet…" };
  if (blockers.includes("allowlist_unavailable")) {
    if (readingAgain) return { waiting: "Checking the allowlist" };
    return { block: { reason: "Allowlist didn’t load. Try again", fix: readAgain } };
  }
  return { block: { reason: "Not available for this sale yet" } };
}

/** Before the route and the limits: they have no amount to speak of. */
function typedBlock({ problem }: CommitButtonState, { focusAmount }: CommitButtonPaths): Hold | null {
  return problem ? { block: { reason: problem.reason, tone: problem.tone, goTo: focusAmount } } : null;
}

/** The swap into the sale's coin. */
function routeBlock({ route, short, paySymbol }: CommitButtonState, { focusAmount, pickCoin, refreshQuote }: CommitButtonPaths): Hold | null {
  if (route === null) return null;
  // A coin that can never pay says so whatever the wallet holds: a smaller amount of it would not help.
  if (route === "unsupported") return { block: { reason: "Pay with another coin", tone: "wrong", goTo: pickCoin } };
  // The balance does not wait for a route: a known shortfall is the first thing to fix.
  if (short) return { block: notEnough(paySymbol, focusAmount) };
  switch (route) {
    case "ready":
      return null;
    case "idle":
      return { block: { reason: "Enter an amount", goTo: focusAmount } };
    case "quoting":
    case "submitting":
      return { waiting: "Finding a route" };
    case "no-route":
      return { block: { reason: "No route. Try another coin", tone: "wrong", goTo: pickCoin } };
    case "insufficient-balance":
      return { block: notEnough(paySymbol, focusAmount) };
    case "expired":
      return { block: { reason: "Quote expired. Refresh it", fix: refreshQuote } };
    case "temporary-error":
      return { block: { reason: "Couldn’t get a price. Try again", fix: refreshQuote } };
  }
}

const notEnough = (symbol: string, goTo: () => void) => ({ reason: `Not enough ${symbol}`, tone: "wrong", goTo }) as const;

/** What the trader typed. */
function amountBlock({ refusal, input }: CommitButtonState, { focusAmount, openMessage }: CommitButtonPaths): CommitButton["block"] {
  switch (refusal) {
    case "empty":
      return { reason: "Enter an amount", goTo: focusAmount };
    case "min": {
      const minimum = minimumLabel(input);
      return { reason: minimum ? `Minimum is ${minimum}` : "Enter a larger amount", tone: "wrong", goTo: focusAmount };
    }
    case "cap": {
      const cap = capLabel(input);
      return { reason: cap ? `Wallet limit is ${cap}` : "That’s over the wallet limit", tone: "wrong", goTo: focusAmount };
    }
    case "why":
      return { reason: "Fix your thesis", tone: "wrong", goTo: openMessage };
    default:
      return null;
  }
}
