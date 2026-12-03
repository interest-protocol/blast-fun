/*
 * The board's phone screen, for examples only: blocks that sit in the Home scroller (the ticker, rows)
 * or float over it (tab bar, lane pill, menus, sheets) are shown in the same frame, under the board's
 * sticky header, so they render over the same backdrop and in the same layers as on the board. It draws
 * the shared ring and sparkline gradients once, as the screen root does.
 */
import type { ReactNode, Ref } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { PhoneHeader } from "./PhoneHeader.tsx";
import styles from "./example-phone-stage.module.css";

export function PhoneStage({ children, over, frameRef }: Readonly<{ children: ReactNode; over?: ReactNode; frameRef?: Ref<HTMLDivElement> }>) {
  return (
    <div className={styles.frame} ref={frameRef}>
      <KitDefs />
      <div className={`nosb ${styles.scroll}`}>
        <div className={styles.fill}>
          <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={{ value: "$14,251", today: { text: "+$96", dir: "up" } }} />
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
