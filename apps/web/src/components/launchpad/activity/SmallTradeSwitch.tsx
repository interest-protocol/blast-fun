import type { Ref } from "react";
import { Switch } from "#web/components/blast-ui/Checkbox.tsx";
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
