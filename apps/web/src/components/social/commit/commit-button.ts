import type { ActionBlock, MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { groupedExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { timeLeft } from "@blast/core/web/format.ts";
import { capLabel, minimumLabel, type CommitInput, type CommitRefusal } from "@blast/core/modules/social/commit/quote.ts";

import type { WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";
import type { PaymentStatus } from "./payment-status";

/** "Buy WTF". Until the coin is known the button says only what it does. */
export const buyVerb = (symbol: string | undefined): string => (symbol ? `Buy ${symbol.replace(/^\$/, "")}` : "Buy");

/** What stops a buyer whatever they type. A presale's page says it in the same words as its form. */
export const STOPPED = {
  notListed: "You’re not on the allowlist",
  limit: "Wallet limit reached",
  full: "Sale is full",
  checking: "Checking the allowlist",
  signIn: "Sign in to buy",
} as const;

/** Read out while only the allowlist may buy, and everyone may later. */
export const NOT_FOR_ALL_YET = "Not open to everyone yet";

/** Only time opens it. What is read out leaves the time out: it would be read again at every tick. */
export const opensToEveryone = (inMs: number): ActionBlock => ({ reason: `Opens to everyone in ${timeLeft(inMs)}`, said: NOT_FOR_ALL_YET, tone: "locked" });

export type CommitButton = Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress" | "buys" | "asPressed" | "terms">;

export type CommitButtonState = Readonly<{
  session: Readonly<{ signedIn: boolean; sessionPending?: boolean }>;
  /** Off while the dialog around the form is closed. */
  active: boolean;
  /** The step under way: "Confirm in your wallet". */
  working: string | null;
  input: CommitInput;
  refusal: CommitRefusal;
  /** When a sale only its allowlist may buy in opens to every wallet; undefined when it never does. */
  opensToAllMs?: number;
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
  const base: CommitButton = { verb: member ? commitVerb(state) : STOPPED.signIn, onPress: member ? paths.commit : paths.signIn, buys: member, working };
  if (!state.active) return { ...base, waiting: true };
  if (session.sessionPending) return { ...base, waiting: "Restoring your session" };
  if (!session.signedIn) return base;
  const held = closedBlock(state, paths) ?? routeBlock(state, paths);
  if (held) return { ...base, ...held };
  const wrong = amountBlock(state, paths);
  if (wrong) return { ...base, block: wrong };
  if (state.balance.status === "loading") return { ...base, waiting: "Checking your balance" };
  if (state.balance.status === "unavailable") {
    const { retry } = state.balance;
    return { ...base, block: retry ? { reason: BALANCE_FAILED, fix: retry } : { reason: "Balance couldn’t load", tone: "wrong" } };
  }
  if (refusal === "insufficient" || state.short) return { ...base, block: { reason: `Add ${state.input.payWith}`, fix: paths.deposit } };
  return base;
}

/** "Buy WTF · 50 SUI": what the press pays, in the coin it pays with, to its last digit. */
function commitVerb({ input, pays, paySymbol }: CommitButtonState): string {
  const verb = buyVerb(input.sale.symbol);
  if (pays === null || pays.n === 0n) return verb;
  const figure = groupedExact(pays, pays.scale);
  if (paySymbol !== "USDC") return `${verb} · ${figure} ${paySymbol}`;
  // Dollars show no cents, or at least two digits of them: $100, $12.50.
  const cents = figure.split(".")[1];
  return `${verb} · $${cents?.length === 1 ? `${figure}0` : figure}`;
}

type Hold = Pick<CommitButton, "block" | "waiting" | "working">;

const locked = (reason: string): Hold => ({ block: { reason, tone: "locked" } });

/** What nothing in the form changes: the sale, its allowlist, the wallet's limit. */
function closedBlock(state: CommitButtonState, paths: CommitButtonPaths): Hold | null {
  switch (state.refusal) {
    case "blocked":
      return offBlock(state, paths);
    case "closed":
      return locked("Not taking commitments now");
    case "full":
      return locked(STOPPED.full);
    case "allowlist": {
      const wait = (state.opensToAllMs ?? 0) - state.input.nowMs;
      return wait > 0 ? { block: opensToEveryone(wait) } : locked(STOPPED.notListed);
    }
    case "allocation_used":
      return locked(STOPPED.limit);
    default:
      return null;
  }
}

function offBlock({ input: { blockers }, readingAgain }: CommitButtonState, { readAgain }: CommitButtonPaths): Hold {
  if (blockers.includes("presale_not_deployed")) return locked("Not open yet");
  if (blockers.includes("wallet_missing")) return { working: "Setting up your wallet…" };
  if (blockers.includes("allowlist_unavailable")) {
    if (readingAgain) return { waiting: STOPPED.checking };
    return { block: { reason: "Allowlist didn’t load. Try again", fix: readAgain } };
  }
  return { block: { reason: "Not available for this sale yet" } };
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
