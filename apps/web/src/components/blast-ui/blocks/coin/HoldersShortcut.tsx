import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "./bonding-coin.module.css";

/** A holder count that opens the coin page's Holders tab, scrolled into view and focused. */
export function HoldersShortcut({ count }: Readonly<{ count: string }>) {
  return <KitButton variant="text" className={styles.holderShortcut} aria-label={"Show " + count + " holders"} onClick={event => {
    const root = event.currentTarget.closest("[data-coin-page], main");
    const tab = root?.querySelector<HTMLElement>('[role="tab"][aria-controls$="-holders-panel"]');
    tab?.click();
    tab?.focus({ preventScroll: true });
    tab?.scrollIntoView({ block: "center" });
  }}>{count}</KitButton>;
}
