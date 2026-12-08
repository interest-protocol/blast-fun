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
 * The switch hides every trade in the window: say so, and show them in one tap. The button leaves with this state,
 * so focus moves to the switch it just turned off (`filter`), never to the page body.
 */
export function OnlySmallTrades({ filter, onShow }: Readonly<{
  filter: RefObject<HTMLButtonElement | null>;
  onShow: () => void;
}>) {
  return <EmptyState compact role="status" title="These trades are all under $1" action={<Button size="sm" onClick={() => {
    filter.current?.focus();
    onShow();
  }}>Show small trades</Button>} />;
}
