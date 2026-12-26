import type { BridgeMainAction } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";

import type { WalletCoinBalance } from "../coins/use-wallet-coin-balance.ts";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";
import { BALANCE_FAILED_TEXT, type BridgeAction, type ChainInfo, type SourceToken } from "./bridge-model.ts";

type AmountPaths = Readonly<{ focusAmount: () => void; retryBalance: (() => void) | null }>;

/** The line above the button says why, with its code: a limit, no route, or a coin the bridge does not take. */
function noPrice(focusAmount: () => void): ActionBlock {
  return { reason: "Change the amount or the coin", tone: "wrong", goTo: focusAmount };
}

/** The line above says what failed, with its code. */
function tryAgain(fix: () => void): ActionBlock {
  return { reason: "Try again", fix };
}

/** Why the amount cannot be sent, in both directions; null once it can. The field says what is `invalid` about it. */
function amountBlock({ symbol, atoms, invalid, short }: Readonly<{ symbol: string; atoms: bigint | null; invalid: boolean; short: boolean }>, focusAmount: () => void): ActionBlock | null {
  if (invalid) return { reason: "Check the amount", tone: "wrong", goTo: focusAmount };
  if (atoms === null) return { reason: "Enter an amount", goTo: focusAmount };
  return short ? { reason: notEnough(symbol), tone: "wrong", goTo: focusAmount } : null;
}

const notEnough = (symbol: string): string => `Not enough ${symbol}`;

/** What the amount says when it is more than the wallet holds and the button speaks of something else first; null otherwise. */
export function shortNote(short: boolean, button: BridgeMainAction, symbol: string): string | null {
  return short && button.block?.reason !== notEnough(symbol) ? `${notEnough(symbol)}.` : null;
}

/** The failed balance read with its code, once it belongs to a known account: the button only offers the retry. */
export function bridgeOutBalanceNote({ balance, sender }: Readonly<{ balance: WalletCoinBalance; sender: string | null }>): string | null {
  return sender && balance.status === "unavailable" && !balance.retrying ? BALANCE_FAILED_TEXT : null;
}

function balanceBlock(retry: (() => void) | null): ActionBlock {
  return retry ? { reason: BALANCE_FAILED, fix: retry } : { reason: "Balance couldn’t load", tone: "wrong" };
}

/** Into Sui: each step of `bridgeAction` in the button's words. `press` runs that step. */
export function bridgeInButton(action: BridgeAction, { chain, token, atoms, invalid, balanceFailed, working }: Readonly<{
  chain: ChainInfo;
  token: SourceToken;
  atoms: bigint | null;
  invalid: boolean;
  balanceFailed: boolean;
  /** What the wallet or the network is doing now. */
  working: string | null;
}>, { press, focusAmount, retryBalance }: AmountPaths & Readonly<{ press: () => void }>): BridgeMainAction {
  const button = (state: Partial<BridgeMainAction> = {}): BridgeMainAction => ({ verb: "Bridge", onPress: press, working, ...state });
  const connect = `Connect ${chain.label} wallet`;
  switch (action.kind) {
    case "paused":
      return button({ block: { reason: "Bridging is paused", tone: "wrong" } });
    case "wait":
      return button({ ...(action.connect && { verb: connect }), waiting: "Loading your account" });
    case "signIn":
      return button({ verb: "Sign in" });
    case "connect":
      return button({ verb: connect });
    case "switch":
      return button({ verb: `Switch to ${chain.label}` });
    case "checkSolana":
      return button({ verb: "Check Solana transfer" });
    case "checkedWallet":
      return button({ verb: "I checked, start over" });
    case "enter":
    case "short":
      return button({ block: amountBlock({ symbol: token.symbol, atoms, invalid, short: action.kind === "short" }, focusAmount) });
    case "balance":
      return button(balanceFailed ? { block: balanceBlock(retryBalance) } : { waiting: "Loading your balance" });
    case "quoting":
      return button({ waiting: "Getting a price" });
    case "refused":
      return button({ block: noPrice(focusAmount) });
    case "retry":
      return button({ block: tryAgain(press) });
    case "approve":
      return button({ verb: `Approve ${token.symbol}` });
    case "requote":
      return button({ verb: "Bridge at new rate" });
    case "busy":
    case "bridge":
      return button();
  }
}

export type BridgeOutState = Readonly<{
  signedIn: boolean;
  connected: boolean;
  /** Whether the wallet can sign the proof Mayan asks for. */
  signs: boolean;
  wrongChain: boolean;
  chain: string;
  /** An earlier send has no known result yet. */
  unsettled: boolean;
  /** The Blast wallet's address is known. */
  accountReady: boolean;
  symbol: string;
  atoms: bigint | null;
  invalid: boolean;
  balance: WalletCoinBalance;
  short: boolean;
  /** Why there is no price, and whether asking again can help. */
  quoteIssue: Readonly<{ retry: boolean }> | null;
  /** The terms on screen are the ones a press sends. */
  ready: boolean;
  /** The fee pop-up asks for the last press. */
  reviewing: boolean;
  repriced: boolean;
  working: string | null;
}>;

type BridgeOutPaths = Readonly<Record<"focusAmount" | "signIn" | "connect" | "switchChain" | "checkLastSend" | "requote" | "send", () => void>>;

/** Out of Sui: first the wallet that receives, then the amount, then its price. */
export function bridgeOutButton(state: BridgeOutState, paths: BridgeOutPaths): BridgeMainAction {
  const { working, chain, quoteIssue } = state;
  const { focusAmount } = paths;
  const step = (verb: string, onPress: () => void): BridgeMainAction => ({ verb, onPress, working });
  const block = (reason: ActionBlock): BridgeMainAction => ({ ...step("Bridge", paths.send), block: reason });
  const wait = (waiting: string | true): BridgeMainAction => ({ ...step("Bridge", paths.send), waiting });

  if (state.reviewing) return wait(true);
  if (state.unsettled) return block({ reason: "Check your last send", fix: paths.checkLastSend });
  if (quoteIssue?.retry) return block(tryAgain(paths.requote));
  if (!state.signedIn) return step("Sign in", paths.signIn);
  if (!state.connected) return step(`Connect ${chain} wallet`, paths.connect);
  if (state.wrongChain) return step(`Switch to ${chain}`, paths.switchChain);
  if (!state.signs) return block({ reason: "Use a wallet that signs messages", tone: "wrong", goTo: paths.connect });
  const amount = amountBlock(state, focusAmount);
  if (amount) return block(amount);
  if (quoteIssue) return block(noPrice(focusAmount));
  if (!state.accountReady) return wait("Loading your account");
  const { balance } = state;
  if (balance.status === "unavailable" && !balance.retrying) return block(balanceBlock(balance.retry));
  if (balance.status !== "ready") return wait("Loading your balance");
  if (!state.ready) return wait("Getting a price");
  return step(state.repriced ? "Bridge at new rate" : "Bridge", paths.send);
}
