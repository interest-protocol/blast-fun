"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useId, type ReactNode } from "react";
import { SegTabs } from "../../kit/Seg.tsx";
import styles from "./bonding-coin.module.css";

export function CoinDetailTabs<V extends string>({ tabs, value, onChange, scrollable }: Readonly<{
  tabs: readonly { value: V; label: string; panel: ReactNode }[];
  value: V;
  onChange: (value: V) => void;
  scrollable?: boolean;
}>) {
  const id = useId();
  const control = <SegTabs className={toolbar.control} aria-label="Coin details" size="lg" items={tabs.map(({ value, label }) => ({
    value, label, id: id + value, "aria-controls": id + value + "-panel",
  }))} value={value} onValueChange={onChange} />;
  return <>
    {scrollable ? <div className={styles.detailTabs}>{control}</div> : control}
    {tabs.map(({ value: key, panel }) => <div key={key} className={styles.detailPanel} data-kind={key}
      role="tabpanel" hidden={key !== value} id={id + key + "-panel"} aria-labelledby={id + key}>{panel}</div>)}
  </>;
}
