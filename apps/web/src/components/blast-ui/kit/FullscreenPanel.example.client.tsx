"use client";

import { FullscreenPanel, useFullscreenPanel } from "./FullscreenPanel.tsx";
import { KitButton } from "./KitButton.tsx";
import styles from "#web/components/launchpad/chart/Chart.module.css";

export function PanelExample() {
  const { expanded, trigger, toggle, dialog, closed } = useFullscreenPanel("[data-chart-preview]");
  return <>
    <div data-chart-preview="">
      <KitButton ref={trigger} aria-expanded={!!expanded} onClick={toggle}>{expanded ? "Exit full screen" : "Full screen"}</KitButton>
    </div>
    <FullscreenPanel ref={dialog} className={styles.fullChart} label="Chart" onClose={closed} />
  </>;
}
