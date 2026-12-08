import type { Ref, RefObject } from "react";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Switch } from "#web/components/blast-ui/Checkbox.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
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

/**
 * The switch hides every trade in the window, and the rows show it: say so, and show them in one tap.
 */
export function OnlySmallTrades(props: Readonly<{ filter: RefObject<HTMLButtonElement | null>; onShow: () => void }>) {
  return <ShowSmallTrades {...props} title="These trades are all under $1" />;
}

/**
 * The window traded, but the read left out every trade under $1, so nothing here proves the switch will reveal one:
 * this promises nothing beyond the filter.
 */
export function NoDollarTrades(props: Readonly<{ filter: RefObject<HTMLButtonElement | null>; onShow: () => void }>) {
  return <ShowSmallTrades {...props} title="No trades of $1 or more" />;
}

/** The button leaves with this state, so focus moves to the switch it just turned off (`filter`), never to the page body. */
function ShowSmallTrades({ filter, onShow, title }: Readonly<{
  filter: RefObject<HTMLButtonElement | null>;
  onShow: () => void;
  title: string;
}>) {
  return <EmptyState compact role="status" title={title} action={<Button size="sm" onClick={() => {
    filter.current?.focus();
    onShow();
  }}>Show small trades</Button>} />;
}
