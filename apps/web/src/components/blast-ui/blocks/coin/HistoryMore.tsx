import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import type { MouseEvent } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./bonding-coin.module.css";

/** The press under a coin's list that brings rows the page does not have yet. With none left there is no button: scrolling reads the rest. */
export function HistoryMore({ load, loading = false, label, retry, disabled }: Readonly<{
  load?: () => void; loading?: boolean; label: string; retry?: string; disabled?: boolean;
}>) {
  if (!load && !loading) return null;
  function advance(event: MouseEvent<HTMLButtonElement>) {
    const panel = event.currentTarget.closest<HTMLElement>("[data-activity-panel]");
    if (panel && !retry) panel.scrollBy({ top: Math.max(1, panel.clientHeight - 128), behavior: "instant" });
    load?.();
  }
  return <div className={styles.historyEnd}>
    <KitButton className={toolbar.action} size="md" onClick={advance} disabled={disabled}
      loading={loading} loadingLabel={label}>{retry ?? "Show more"}</KitButton>
  </div>;
}
