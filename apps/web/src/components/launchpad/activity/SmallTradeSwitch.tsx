import type { ReactNode, Ref, RefObject } from "react";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Switch } from "#web/components/blast-ui/Checkbox.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./Activity.module.css";

export function SmallTradeSwitch({ checked, onCheckedChange, ref }: Readonly<{
  checked: boolean;
  ref?: Ref<HTMLButtonElement>;
  onCheckedChange: (checked: boolean) => void;
}>) {
  return <label className={styles.tradeFilter}>
    Hide trades under $1
    <Switch ref={ref} checked={checked} onCheckedChange={onCheckedChange} />
  </label>;
}

type ShowSmallTradesProps = Readonly<{
  /** The switch: the button leaves with this state, so focus moves there, never to the page body. */
  filter: RefObject<HTMLButtonElement | null>;
  onShow: () => void;
  /** Another way out of the empty list, beside "Show small trades". */
  extra?: ReactNode;
}>;

/**
 * The switch hides every trade in the window, and the window is known to have traded: every trade in it is
 * under $1 (tiny ones never count), so say so, and show them in one tap.
 */
export function OnlySmallTrades(props: ShowSmallTradesProps) {
  return <ShowSmallTrades {...props} title="These trades are all under $1" />;
}

/** The switch is on and nothing is listed, with no proof of what it hides: say what it does, and lift it in one tap. */
export function SmallTradesHidden(props: ShowSmallTradesProps) {
  return <ShowSmallTrades {...props} title="Trades under $1 are hidden" />;
}

function ShowSmallTrades({ filter, onShow, extra, title }: ShowSmallTradesProps & Readonly<{ title: string }>) {
  return <EmptyState compact role="status" title={title} action={<>
    <Button size="sm" onClick={() => {
      filter.current?.focus();
      onShow();
    }}>Show small trades</Button>
    {extra}
  </>} />;
}

/**
 * The switch's other setting is still reading and nothing is listed: the same box as the state it replaces, a
 * skeleton title over a busy button, so nothing moves when the answer lands.
 */
export function SmallTradesPending() {
  return <EmptyState compact title={<SkeletonText>Trades under $1 are hidden</SkeletonText>}
    action={<Button size="sm" loading loadingLabel="Reading trades">Show small trades</Button>} />;
}
