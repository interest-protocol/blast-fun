import type { MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { capLabel, coinMoney, minimumLabel, type CommitInput, type CommitRefusal } from "@blast/core/modules/social/commit/quote.ts";
import type { CommitBlocker } from "@blast/core/web/contracts/commit.ts";

import type { WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";
import type { PaymentStatus } from "./payment-status";

export type CommitButton = Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress" | "buys" | "asPressed" | "terms">;

export type CommitButtonState = Readonly<{
  session: Readonly<{ signedIn: boolean; sessionPending?: boolean }>;
  /** Off while the dialog around the form is closed. */
  active: boolean;
  /** The step under way: "Confirm in your wallet". */
  working: string | null;
  input: CommitInput;
  refusal: CommitRefusal;
  /** What leaves the wallet, in the sale's own coin. */
  pay: number;
  purchase: boolean;
  /** The swap into the sale's coin; null when the wallet pays with that coin. */
  route: PaymentStatus | null;
  paySymbol: string;
  balance: WalletCoinBalance;
  /** More than the wallet can spend, by its own fresh balance. */
  short: boolean;
}>;

export type CommitButtonPaths = Readonly<Record<"signIn" | "commit" | "deposit" | "refreshQuote" | "focusAmount" | "pickCoin" | "openMessage", () => void>>;

/** The presale form's main button: why it cannot commit yet and where a press leads, or the commitment itself. */
export function commitButton(state: CommitButtonState, paths: CommitButtonPaths): CommitButton {
  const { session, working, refusal } = state;
  const member = session.signedIn && !session.sessionPending;
  const base: CommitButton = { verb: member ? commitVerb(state) : "Sign in", onPress: member ? paths.commit : paths.signIn, buys: member, working };
  if (!state.active) return { ...base, waiting: true };
  if (session.sessionPending) return { ...base, waiting: "Restoring your session" };
  if (!session.signedIn) return base;
  const held = closedBlock(state) ?? routeBlock(state, paths);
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

function commitVerb({ route, purchase, pay, input }: CommitButtonState): string {
  if (route !== null) return "Swap & contribute";
  return purchase ? `Buy allocation · ${coinMoney(pay, input.payWith)}` : `Blast ${coinMoney(pay, input.payWith)}`;
}

/** What nothing in the form changes: the sale, its allowlist, the wallet's limit. */
function closedBlock({ refusal, input }: CommitButtonState): Pick<CommitButton, "block" | "waiting"> | null {
  switch (refusal) {
    case "blocked":
      return offBlock(input.blockers);
    case "closed":
      return { block: { reason: "Not taking commitments now" } };
    case "allowlist":
      return { block: { reason: "You’re not on the allowlist" } };
    case "allocation_used":
      return { block: { reason: "Wallet limit reached" } };
    default:
      return null;
  }
}

/** The line above says the rest (`commitOffLine`). */
function offBlock(blockers: readonly CommitBlocker[]): Pick<CommitButton, "block" | "waiting"> {
  if (blockers.includes("presale_not_deployed")) return { block: { reason: "Not open yet" } };
  if (blockers.includes("wallet_missing")) return { waiting: "Setting up your wallet" };
  if (blockers.includes("allowlist_unavailable")) return { block: { reason: "The allowlist didn’t load", tone: "wrong" } };
  return { block: { reason: "Not available for this sale yet" } };
}

/** The swap into the sale's coin. The line above says why there is none. */
function routeBlock({ route, short, paySymbol }: CommitButtonState, { focusAmount, pickCoin, refreshQuote }: CommitButtonPaths): Pick<CommitButton, "block" | "waiting"> | null {
  if (route === null) return null;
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
      return { block: { reason: "Try another coin or amount", tone: "wrong", goTo: focusAmount } };
    case "unsupported":
      return { block: { reason: "Pay with another coin", tone: "wrong", goTo: pickCoin } };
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
