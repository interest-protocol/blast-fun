/*
 * The board's phone screen, for examples only: blocks that sit in the Home scroller (the ticker, rows)
 * or float over it (tab bar, lane pill, menus, sheets) are shown in the same frame, under the board's
 * sticky header, so they render over the same backdrop and in the same layers as on the board.
 */
import type { ReactNode } from "react";

import { PhoneHeader } from "./PhoneHeader.tsx";
import styles from "./example-phone-stage.module.css";

export function PhoneStage({ children, over }: Readonly<{ children: ReactNode; over?: ReactNode }>) {
  return (
    <div className={styles.frame}>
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
