import { reviewLaunch, showLaunchNotices, visibleIssues, type LaunchState } from "./launch-store";
import { launchBlockedReason } from "./launch-review-model";
import type { LaunchPayment } from "./launch-payment";
import type { LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";

type Paths = Readonly<{
  deposit: () => void;
  /** Balances are hidden: next to a known cost, the missing amount would give the balance away. */
  amountsHidden: boolean;
}>;

/** What stands between the creator and Launch. The first stands on the button, the next one under it. */
export function launchBlocks(state: LaunchState, payment: LaunchPayment, issues: readonly LaunchIssue[], paths: Paths): readonly ActionBlock[] {
  if (payment.eligible || state.sheetOpen || state.publishedLaunchId) return [];
  // The notice at the top of the page says what a reload throws away.
  if (state.saveConflict) return [{ reason: "Draft saving is paused", tone: "wrong", goTo: showLaunchNotices }];
  if (state.staleDraft) return [{ reason: "Reload to verify your saved draft", fix: () => location.reload() }];
  return [moneyBlock(payment, paths), missingBlock(state, issues), stuckBlock(state, payment)].filter((block) => block !== null);
}

/** Money the wallet is short of, or could not be read. Each has its own way on. */
function moneyBlock({ costs, short, routeRetry, failed }: LaunchPayment, { deposit, amountsHidden }: Paths): ActionBlock | null {
  if (!costs) return null;
  if (routeRetry) return { reason: "Try the swap quote again", fix: routeRetry };
  if (short) return { reason: amountsHidden ? "Add funds" : short, fix: deposit };
  return failed?.retry ? { reason: BALANCE_FAILED, tone: "wrong", goTo: failed.retry } : null;
}

/** What the form still misses. A press shows every error and brings the first one into view. */
function missingBlock(state: LaunchState, issues: readonly LaunchIssue[]): ActionBlock | null {
  const visible = visibleIssues(state, issues);
  const reason = launchBlockedReason(state, visible);
  if (reason === null) return null;
  // What a launch under way already sent is fixed.
  return visible.length > 0 && !state.publishing ? { reason, goTo: () => reviewLaunch(visible) } : { reason };
}

/** Nothing on the form solves these. */
function stuckBlock(state: LaunchState, { costs, failed }: LaunchPayment): ActionBlock | null {
  if (!costs) return { reason: "Launch costs unavailable", tone: "wrong" };
  if (!failed || state.checkingWallet || state.reopening) return null;
  return { reason: "Verify your selected wallet to launch", tone: "wrong", goTo: showLaunchNotices };
}

/** What Launch waits for once nothing blocks it, read out. */
export function launchWait(state: LaunchState, payment: LaunchPayment, issues: readonly LaunchIssue[]): string {
  if (state.checkingWallet) return "Checking your wallet";
  if (payment.restoring) return "Checking launch progress";
  if (payment.quoting) return "Getting swap quotes";
  if (payment.loading) return payment.costs?.separate ? "Checking balances" : "Checking SUI balance";
  return visibleIssues(state, issues).length < issues.length ? "Loading starting amounts" : "Updating draft";
}

/** What the button's short reason leaves out: why no swap covers the payment, or the code of a balance that did not load. */
export function paymentDetail({ failed, refusal, routeRetry }: LaunchPayment, amountsHidden: boolean): string | null {
  // These name what the wallet holds.
  if (refusal) return amountsHidden && !routeRetry ? null : refusal;
  return failed?.retry ? diagnosticMessage("", { code: failed.code, requestId: failed.requestId }) : null;
}
