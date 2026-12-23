import { useId, useMemo, useState, type ReactNode } from "react";

import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { FactRows, FormSection, TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CoinMark } from "../create/fields";
import { quoteLabel } from "./launch-format";
import { launchFinePrint, launchTerms } from "./launch-facts.tsx";
import { launchVerb, useLaunchEnd } from "./launch-end.tsx";
import { LaunchMarketCaps } from "./LaunchMarketCaps.tsx";
import { currentLaunchPayment, reviewedRouteOf, type LaunchPayment } from "./launch-payment";
import { launchReviewGroups } from "./launch-review-rows.tsx";
import { issuesOf, launchStore, type LaunchState } from "./launch-store";
import styles from "./launch-card.module.css";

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
    <ReviewHead state={state} titleRef={titleRef} />
    <div className={styles.reviewCaps}><LaunchMarketCaps rules={rules} state={state} /></div>
    <TransactionForm aria-label="Review launch" {...end} action={{ asPressed: true, onPress: confirm, ...action, block: action.block ? leaving(action.block, onLeave) : null, "data-confirm-launch": "" }}
      details={launchFinePrint(state, payment, amountsHidden)} dock={dock} locked={false}
      settings={<Groups rules={rules} state={state} />} />
  </div>;
}

/** What is wrong is on the page behind the sheet: the way there closes this one first. */
function leaving(block: ActionBlock, onLeave: ReviewProps["onLeave"]): ActionBlock {
  const { goTo } = block;
  return goTo ? { ...block, goTo: () => onLeave(goTo) } : block;
}

/** The coin as traders will meet it: its banner, its picture, its name and its pair. */
function ReviewHead({ state, titleRef }: Pick<ReviewProps, "state" | "titleRef">) {
  const { draft } = state;
  const banner = state.coverPreview ?? state.cover?.url;
  return <div className={styles.reviewHead}>
    {/* eslint-disable-next-line @next/next/no-img-element -- the creator's uploaded banner */}
    {banner ? <img alt="Coin banner" data-banner="" height={512} src={banner} width={1536} /> : null}
    <div className={styles.reviewCoin}>
      <CoinMark draft={draft} logo={state.logoPreview ?? state.logoUrl} size="s56" />
      <div>
        <h2 id="lc-sheet-title" ref={titleRef} tabIndex={-1}><span className="vh">Review launch: </span>{draft.name.trim()}</h2>
        <span><Ticker symbol={draft.symbol} /> / {quoteLabel(draft.quote_type)}</span>
      </div>
    </div>
  </div>;
}

/** Each group on one line; a press shows every value in it. */
function Groups({ state, rules }: Pick<ReviewProps, "state" | "rules">) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const { draft } = state;
  return launchReviewGroups(state, rules).map(({ title, value, rows, wallets }, index) => (
    <FormSection id={`${id}-${index}`} key={title} label={title} onToggle={() => setOpen(open === title ? null : title)} open={open === title} value={value}>
      {index === 0 ? <Said words={[draft.tagline, draft.description]} /> : null}
      <FactRows rows={[...rows, ...wallets.map(({ label, address }) => ({ label, value: <FullAddress address={address} />, wide: true as const }))]} />
    </FormSection>
  ));
}

/** The creator's own words, whole. */
function Said({ words }: Readonly<{ words: readonly string[] }>): ReactNode {
  const said = words.filter((line) => line.trim());
  return said.length > 0 ? <div className={styles.said}>{said.map((line) => <div key={line}>{line}</div>)}</div> : null;
}

/** The last look before it is fixed, so nothing of the address is left out. */
function FullAddress({ address }: Readonly<{ address: string }>) {
  return <span className={styles.address}>{address}<CopyButton label="Copy this address" onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} /></span>;
}
