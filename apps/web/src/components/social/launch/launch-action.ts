import { reviewLaunch, showLaunchNotices, visibleIssues, type LaunchState } from "./launch-store";
import { launchBlockedReason } from "./launch-review-model";
import type { LaunchPayment } from "./launch-payment";
import type { LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { diagnosticMessage, splitDiagnostic } from "#web/lib/errors.ts";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";

type Paths = Readonly<{
  deposit: () => void;
  /** Balances are hidden: next to a known cost, the missing amount would give the balance away. */
  amountsHidden: boolean;
}>;

/** What stands between the creator and Launch: `block` on the button, `next` in the row under it. */
export type LaunchBlocks = Readonly<{ block: ActionBlock | null; next: ActionBlock | null }>;

export function launchBlocks(state: LaunchState, payment: LaunchPayment, issues: readonly LaunchIssue[], paths: Paths): LaunchBlocks {
  if (payment.eligible || state.sheetOpen || state.publishedLaunchId) return { block: null, next: null };
  // The notice at the top of the page says what a reload throws away.
  if (state.saveConflict) return { block: { reason: "Draft saving is paused", tone: "wrong", goTo: showLaunchNotices }, next: null };
  if (state.staleDraft) return { block: { reason: "Reload to verify your saved draft", fix: () => location.reload() }, next: null };
  const money = moneyBlock(payment, paths);
  const [first = null, second = null] = [money, missingBlock(state, issues), stuckBlock(state, payment)].filter((block) => block !== null);
  // Money comes first, so while it is read the button waits rather than change its reason once the answer lands.
  if (money === null && (state.checkingWallet || payment.loading)) return { block: null, next: first };
  return { block: first, next: second };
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
  if (state.publishing) return reason === null ? firstBuyBlock(visible) : { reason };
  if (reason === null) return null;
  return visible.length > 0 ? { reason, goTo: () => reviewLaunch(visible) } : { reason };
}

/** A launch under way already sent everything but its first buy. */
function firstBuyBlock(visible: readonly LaunchIssue[]): ActionBlock | null {
  const wrong = visible.filter((issue) => issue.path === "first_buy");
  return wrong.length > 0 ? { reason: "Fix the first buy to launch", goTo: () => reviewLaunch(wrong) } : null;
}

/** Nothing on the form solves these. */
function stuckBlock(state: LaunchState, { costs, failed }: LaunchPayment): ActionBlock | null {
  if (!costs) return { reason: "Launch costs unavailable", tone: "wrong" };
  if (!failed || failed.retry || state.checkingWallet || state.reopening) return null;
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
  // A refusal's words name what the wallet holds; its code does not.
  if (refusal && amountsHidden && !routeRetry) return `No swap covers this launch. ${splitDiagnostic(refusal).detail ?? ""}`.trim();
  if (refusal) return refusal;
  return failed?.retry ? diagnosticMessage("", { code: failed.code, requestId: failed.requestId }) : null;
}
