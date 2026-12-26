import { useMemo, type ReactNode } from "react";

import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { ReviewGroups, ReviewHead } from "../create/ReviewParts.tsx";
import styles from "../create/review-parts.module.css";
import { quoteLabel } from "./launch-format";
import { launchFinePrint, launchTerms } from "./launch-facts.tsx";
import { launchVerb, useLaunchEnd } from "./launch-end.tsx";
import { LaunchMarketCaps } from "./LaunchMarketCaps.tsx";
import { currentLaunchPayment, reviewedRouteOf, type LaunchPayment } from "./launch-payment";
import { launchReviewGroups } from "./launch-review-rows.tsx";
import { issuesOf, launchStore, type LaunchState } from "./launch-store";

type ReviewProps = Readonly<{
  state: LaunchState;
  rules: LaunchRules;
  payment: LaunchPayment;
  /** The one press that signs. */
  onConfirm: () => void;
  /** Close the review, then go to what needs the creator on the page behind it. */
  onLeave: (then: () => void) => void;
  titleRef: (node: HTMLHeadingElement | null) => void;
  /** The sheet's footer, so the button stays in reach. */
  dock: (end: ReactNode) => ReactNode;
}>;

/** Whether what the creator reads is still what a press would send: the store can be a render ahead. */
function stillShown(shown: LaunchState): boolean {
  const now = launchStore.get();
  return now.reviewing && now.draft === shown.draft && now.draftId === shown.draftId && now.selfAddress === shown.selfAddress
    && now.payRoute === shown.payRoute && now.context === shown.context && now.rules === shown.rules && now.stored === shown.stored;
}

/** Everything the launch sends, read once more on one sheet. Nothing is signed before its button. */
export function LaunchReviewForm({ state, rules, payment, onConfirm, onLeave, titleRef, dock }: ReviewProps) {
  const { draft } = state;
  const { amountsHidden } = useShellPrefs();
  const queries = useAppQueryClient();
  const issues = useMemo(() => issuesOf(state), [state]);
  const { action, ...end } = useLaunchEnd({ state, issues }, payment, launchTerms(state, payment), state.publishing ? launchVerb(state) : "Confirm launch", onLeave);

  function confirm() {
    // A balance read since can pay another way than the one on screen: that is drawn first, and pressed after.
    const now = launchStore.get();
    const next = currentLaunchPayment(now, queries);
    const paysAsShown = reviewedRouteOf(now, next.routed, next.costs) === reviewedRouteOf(state, payment.routed, payment.costs);
    if ((payment.eligible || payment.finish) && stillShown(state) && paysAsShown) onConfirm();
  }

  return <div className={styles.review}>
    <ReviewHead banner={state.coverPreview ?? state.cover?.url} draft={draft} logo={state.logoPreview ?? state.logoUrl} readAs="Review launch: " sheet
      sub={<><Ticker symbol={draft.symbol} /> / {quoteLabel(draft.quote_type)}</>} titleId="lc-sheet-title" titleRef={titleRef} />
    <div className={styles.caps}><LaunchMarketCaps rules={rules} state={state} /></div>
    <TransactionForm aria-label="Review launch" {...end} action={{ asPressed: true, onPress: confirm, ...action, block: action.block ? leaving(action.block, onLeave) : null, "data-confirm-launch": "" }}
      details={launchFinePrint(state, payment, amountsHidden)} dock={dock} locked={false}
      settings={<ReviewGroups groups={launchReviewGroups(state, rules)} />} />
  </div>;
}

/** What is wrong is on the page behind the sheet: the way there closes this one first. */
function leaving(block: ActionBlock, onLeave: ReviewProps["onLeave"]): ActionBlock {
  const { goTo } = block;
  return goTo ? { ...block, goTo: () => onLeave(goTo) } : block;
}
