import { DockBalanceSkeleton, DockPriceSkeleton, DockSkeleton } from "./DockSkeleton.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import shell from "./AppShell.module.css";
import styles from "./HomeDock.module.css";
import { BoltIcon, SwapIcon } from "./Icons.tsx";
import { DisclosureButton } from "./kit/DisclosureButton.tsx";
import { KitButton } from "./kit/KitButton.tsx";

function DockPreview({ accountReady = false }: { accountReady?: boolean }) {
  return <div className={shell.shell} data-kit="">
    <footer className={styles.dock} aria-label="Trading dock">
      {accountReady ? <>
        <div className={styles.market}><DockPriceSkeleton /></div>
        <DockBalanceSkeleton />
        <KitButton aria-label="Swap" className={styles.swap} icon={<SwapIcon />}><span className={styles.swapWord}>Swap</span></KitButton>
        <DisclosureButton size="chip" className={styles.preset} leadingIcon={<BoltIcon className={styles.bolt} />}>
          <span className={styles.quickLabel}>Buy preset</span> <b>2 SUI</b>
        </DisclosureButton>
      </> : <DockSkeleton />}
    </footer>
  </div>;
}

const examples: KitExample[] = [
  { id: "dock-loading", title: "Trading dock on first render", frame: "desktop", height: 100, render: () => <DockPreview /> },
  { id: "dock-wallet-pending", title: "Buy preset ready while balances load", frame: "desktop", height: 100, render: () => <DockPreview accountReady /> },
];

export default examples;
