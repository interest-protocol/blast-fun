import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { NO_PRICE, NOT_TRADING } from "#web/components/social/trade/trade-ticket.ts";

import type { ActionState, PreflightBlock } from "../transaction/action-machine";
import { amountBlock, type AmountRefusal } from "./amount";
import type { TradeDirection } from "./curve-adapter";

/** Where a press on a reason leads. */
type Paths = Readonly<{
  /** Puts the cursor in the amount. */
  toAmount: () => void;
  openSide: (side: TradeDirection) => void;
  /** Reads the coin, its price and the balances again. */
  refresh: () => void;
  /** Reads the balances alone, keeping the ones on screen until then. */
  rereadBalances: () => void;
}>;

/** `short`: the wallet holds less than the amount, so the press goes back to it too. */
export type PaymentBlock = ActionBlock & Readonly<{ short?: true }>;

type Conditions = Readonly<{
  side: TradeDirection;
  /** The side whose sent trade has no known result yet. */
  unresolved: TradeDirection | null;
  /** The coin is still being read. */
  reading: boolean;
  /** Why the coin could not be read. */
  problem: string | null;
  /** The curve takes trades. */
  open: boolean;
  wallet: Readonly<{ signedIn: boolean; pending: boolean; problem: string | null; retry: () => void }> | null;
  /** What stands in the way of paying with another coin. */
  payment: PaymentBlock | null;
  /** `unit`: the coin spent, by the name on screen. */
  amount: Readonly<{ refusal: AmountRefusal | null; over: boolean; unit: string | null }>;
  /** A good amount the curve gives no price for. */
  unpriced: boolean;
}>;

/** Why a curve trade cannot start, the first thing to solve first; null when nothing is known to be wrong. */
export function curveBlock({ side, unresolved, reading, problem, open, wallet, payment, amount, unpriced }: Conditions, paths: Paths): ActionBlock | null {
  if (unresolved && unresolved !== side) return { reason: `Check your ${unresolved} first`, tone: "wrong", goTo: () => paths.openSide(unresolved) };
  if (problem !== null) return { reason: "Trading didn’t load. Try again", fix: paths.refresh };
  if (reading || wallet?.pending) return null;
  // Signing in or another amount does not open a closed curve.
  if (!open) return NOT_TRADING;
  if (wallet?.signedIn === false) return null;
  if (wallet?.problem) return { reason: "Your wallet didn’t load. Try again", fix: wallet.retry };
  if (payment?.short) return shortBlock(payment.reason, payment.goTo, paths);
  if (payment) return payment;
  if (amount.refusal) {
    const { reason, tone } = amountBlock(amount.refusal);
    return { reason, tone, goTo: paths.toAmount };
  }
  if (amount.over) return shortBlock(notEnough(amount.unit), paths.rereadBalances, paths);
  return unpriced ? { reason: NO_PRICE.reason, tone: NO_PRICE.tone, goTo: paths.toAmount } : null;
}

/** The balance on screen can be older than the wallet's, so the press reads it again: a wallet topped up meanwhile is never stuck. */
function shortBlock(reason: string, reread: (() => void) | undefined, { toAmount }: Paths): ActionBlock {
  return {
    reason,
    tone: "wrong",
    goTo: () => {
      reread?.();
      toAmount();
    },
  };
}

const notEnough = (unit: string | null) => (unit === null ? "Not enough balance" : `Not enough ${unit}`);

/** The same for a trade already started: a sent one with no known result, or one the last check refused. */
export function stepBlock<Input>(state: ActionState<Input>, unit: string | null, actions: Readonly<{ recheck: () => void; cancel: () => void }>, paths: Paths): ActionBlock | null {
  if (state.phase === "ambiguous") return { reason: "Check transaction", fix: actions.recheck };
  if (state.phase !== "blocked") return null;
  const after = (then: () => void) => () => {
    actions.cancel();
    then();
  };
  if (state.block.code !== "insufficient-balance") return { reason: "Refresh and try again", fix: after(paths.refresh) };
  const short = isGasShort(state.block) ? GAS_SHORT : shortBlock(notEnough(unit), paths.rereadBalances, paths);
  return { ...short, goTo: after(short.goTo ?? paths.refresh) };
}

export const GAS_SHORT: ActionBlock = { reason: "Not enough SUI for the network fee", tone: "wrong" };

/** The fee is only known once the trade is simulated; the amount is checked before. */
const isGasShort = ({ stage }: PreflightBlock) => stage === "simulation";
