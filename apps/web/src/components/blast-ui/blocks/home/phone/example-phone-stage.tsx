/*
 * The board's phone screen, for examples only: blocks that sit in the Home scroller (the ticker, rows)
 * or float over it (tab bar, lane pill, menus, sheets) are shown in the same frame, under the board's
 * sticky header, so they render over the same backdrop and in the same layers as on the board. It draws
 * the shared ring and sparkline gradients once, as the screen root does.
 */
import clsx from "clsx";
import type { ReactNode, Ref } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { WalletMenuFrame } from "../../../WalletMenuFrame.tsx";
import statusStyles from "../../../ServiceStatus.module.css";
import { PhoneHeader } from "./PhoneHeader.tsx";
import styles from "./example-phone-stage.module.css";

/** Reserve the live status control's space without polling for health in the catalog. */
export function PhoneStatusExample() {
  return <div className={statusStyles.corner}><span className={statusStyles.trigger}><span className={statusStyles.icon} data-tone="healthy" /></span></div>;
}

export function AddressPill() {
  return <WalletMenuFrame header state="slush-active" />;
}

export function PhoneStage({ children, over, frameRef }: Readonly<{ children: ReactNode; over?: ReactNode; frameRef?: Ref<HTMLDivElement> }>) {
  return (
    <div className={styles.frame} ref={frameRef}>
      <KitDefs />
      <div className={clsx("nosb", styles.scroll)}>
        <div className={styles.fill}>
          <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />} wallet={{ value: "$14,251", today: { text: "+$96", dir: "up" } }} />
          {children}
        </div>
      </div>
      {over}
    </div>
  );
}

/** Home's list section (tabs, list card) inside the stage. */
export function StageSection({ children }: Readonly<{ children: ReactNode }>) {
  return <section className={styles.section}>{children}</section>;
}
