import clsx from "clsx";

import { DockBalanceSkeleton, DockPriceSkeleton, DockSkeleton } from "./DockSkeleton.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import shell from "./AppShell.module.css";
import styles from "./HomeDock.module.css";
import { BoltIcon, PlusIcon } from "./Icons.tsx";
import { DisclosureButton } from "./kit/DisclosureButton.tsx";
import chip from "./PresetChip.module.css";

function DockPreview({ accountReady = false }: { accountReady?: boolean }) {
  return <div className={shell.shell} data-kit="">
    <footer className={styles.dock} aria-label="Trading dock">
      <span className={styles.launch}><PlusIcon size={16} strokeWidth={3} /> Launch</span>
      {accountReady ? <>
        <div className={styles.market}><DockPriceSkeleton /></div>
        <DockBalanceSkeleton />
        <DisclosureButton size="chip" className={clsx(chip.chip, styles.preset)} leadingIcon={<BoltIcon className={chip.bolt} />}>
          <span className={chip.label}>Buy preset</span> <b>2 SUI</b>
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
