/*
 * The board's phone screen, for examples only: blocks that sit in the Home scroller (the ticker, rows)
 * or float over it (tab bar, lane pill, menus, sheets) are shown in the same frame, under the board's
 * sticky header, so they render over the same backdrop and in the same layers as on the board. It draws
 * the shared ring and sparkline gradients once, as the screen root does.
 */
import clsx from "clsx";
import type { ReactNode, Ref } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { PaidPlaces } from "../PaidMark.tsx";
import { ExampleFollows } from "../RowFollow.example.client.tsx";
import { EXAMPLE_LEADERS } from "./example-phone-coins.ts";
import { PhoneTicker } from "./PhoneTicker.tsx";
import { PhoneHeader } from "./PhoneHeader.tsx";
import styles from "./example-phone-stage.module.css";

export function ExampleTopTen() {
  return <PaidPlaces keys={new Set(["QNTM", "SWARM"])}><PhoneTicker buy={null} leaders={EXAMPLE_LEADERS} /></PaidPlaces>;
}

export function PhoneStage({ children, over, frameRef }: Readonly<{ children: ReactNode; over?: ReactNode; frameRef?: Ref<HTMLDivElement> }>) {
  return (
    <div className={styles.frame} ref={frameRef}>
      <KitDefs />
      <div className={clsx("nosb", styles.scroll)}>
        <div className={styles.fill}>
          <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTopTen />} wallet={{ value: "$14,251", today: { text: "+$96", dir: "up" } }} />
          <ExampleFollows>{children}</ExampleFollows>
        </div>
      </div>
      {over && <div className={styles.over}>{over}</div>}
    </div>
  );
}

/** Home's list section (tabs, list card) inside the stage. */
export function StageSection({ children }: Readonly<{ children: ReactNode }>) {
  return <section className={styles.section}>{children}</section>;
}
