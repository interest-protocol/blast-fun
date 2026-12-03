import clsx from "clsx";

import styles from "./Change.module.css";

function direction(bps: number | null): "up" | "down" | undefined {
  if (bps === null || bps === 0) return undefined;
  return bps > 0 ? "up" : "down";
}

/** A signed change, green up and red down; `text` already carries its sign and unit. */
export function Change({ bps, text, className }: Readonly<{ bps: number | null; text: string; className?: string }>) {
  return <span className={clsx("num", styles.change, className)} data-dir={direction(bps)} data-slot="change">
    {text}
  </span>;
}
