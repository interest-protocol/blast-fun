import type { ComponentPropsWithRef } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "./OrdersLine.module.css";

/**
 * The wallet's way to its orders, over its coins. One line of one height, whatever its orders are and
 * before they are read, so the coins' Buy and Sell never move under a press (Jose, 2026-12-23).
 */
export function OrdersLine({ note, ...button }: Omit<ComponentPropsWithRef<"button">, "children"> & Readonly<{ note?: string | null }>) {
  return <KitButton {...button} block className={styles.line} start variant="text">Orders{note ? <span className={styles.note}>{note}</span> : null}</KitButton>;
}
