import clsx from "clsx";
import type { ReactNode, Ref, RefObject } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import primitives from "../primitives/primitives.module.css";
import styles from "./Activity.module.css";

export function SmallTradeSwitch({ checked, onCheckedChange, ref, compact }: Readonly<{
  compact?: boolean;
  checked: boolean;
  ref?: Ref<HTMLButtonElement>;
  onCheckedChange: (checked: boolean) => void;
}>) {
  if (compact) return <KitButton variant="text" size="sm" ref={ref} role="switch" aria-checked={checked}
    aria-label="Hide trades under $1" title="Hide trades under $1" onClick={() => onCheckedChange(!checked)}><span>$1+</span></KitButton>;
  return <label className={styles.tradeFilter}>
    Hide trades under $1
    <Switch size="sm" aria-label="Hide trades under $1" ref={ref} checked={checked} onCheckedChange={onCheckedChange} />
  </label>;
}

type ShowSmallTradesProps = Readonly<{
  /** The switch: the button leaves with this state, so focus moves there, never to the page body. */
  filter: RefObject<HTMLButtonElement | null>;
  onShow: () => void;
  /** The list's own way out, before "Show small trades" (e.g. "Show all trades"). */
  lead?: ReactNode;
}>;

/**
 * The switch hides every trade in the window, and the window is known to have traded: every trade in it is
 * under $1 (tiny ones never count), so say so, and show them in one tap.
 */
export function OnlySmallTrades(props: ShowSmallTradesProps) {
  return <SmallTradesEmpty {...props} title={ONLY_SMALL} />;
}

/** The switch is on and nothing is listed, with no proof of what it hides: say what it does, and lift it in one tap. */
export function SmallTradesHidden(props: ShowSmallTradesProps) {
  return <SmallTradesEmpty {...props} title={HIDDEN} />;
}

const ONLY_SMALL = "These trades are all under $1";
const HIDDEN = "Trades under $1 are hidden";
const SHOW = "Show small trades";

/** An empty list the switch may be hiding trades from: `title`, then the list's own way out and "Show small trades". */
export function SmallTradesEmpty({ filter, onShow, lead, title }: ShowSmallTradesProps & Readonly<{ title: string }>) {
  return <EmptyState compact role="status" title={title} action={<span className={styles.smallTradeActions}>
    {lead}
    <KitButton size="sm" onClick={() => {
      filter.current?.focus();
      onShow();
    }}>{SHOW}</KitButton>
  </span>} />;
}

/**
 * The switch's other setting is still reading and nothing is listed: the box of the empty state it replaces, its
 * title and buttons as skeletons of their own size (`lead`: the label of the list's own way out), so nothing moves.
 */
// The skeleton fills wait one `--t4` (`tradeLoading`, design system rule 20), so a quick read never flashes them; the box keeps its size from the start.
/** `children`: the settled box's body, unseen, so the pending box takes its height. */
export function SmallTradesPending({ title = HIDDEN, lead, children }: Readonly<{ title?: string; lead?: string; children?: ReactNode }>) {
  return <EmptyState compact role="status" title={<>
    <span className={clsx(styles.titleSkeleton, styles.tradeLoading)} aria-hidden="true">{title}</span>
    <span className={primitives.srOnly}>Reading trades</span>
  </>} action={<span className={clsx(styles.smallTradeActions, styles.tradeLoading)} aria-hidden="true">
    {lead ? <span className={styles.buttonSkeleton}>{lead}</span> : null}
    <span className={styles.buttonSkeleton}>{SHOW}</span>
  </span>}>{children ? <span className={styles.heldBody} aria-hidden="true">{children}</span> : null}</EmptyState>;
}
