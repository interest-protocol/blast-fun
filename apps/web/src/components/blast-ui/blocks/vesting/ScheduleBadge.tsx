import type { ComponentProps, ReactNode } from "react";
import { ScheduleIcon } from "../../kit/icons.tsx";
import styles from "./VestingList.module.css";

/** The vesting pages' badge: a schedule's state, or what happened to it, as one icon and its word. */
export function ScheduleBadge({ state, icon = state, children }: Readonly<{
  state: "firm" | "risk" | "canceled" | "paid";
  /** The state's own icon unless the word needs another. */
  icon?: ComponentProps<typeof ScheduleIcon>["name"];
  children: ReactNode;
}>) {
  return <span className={styles.badge} data-state={state}><ScheduleIcon name={icon} />{children}</span>;
}
