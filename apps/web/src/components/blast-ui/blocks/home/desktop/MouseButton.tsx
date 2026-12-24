import clsx from "clsx";

import styles from "./MouseButton.module.css";

/** A mouse with the button to press in pink. What the press does stands beside it. */
export function MouseButton({ button, className }: Readonly<{ button: "left" | "right"; className?: string }>) {
  return <>
    <svg aria-hidden="true" className={clsx(styles.mouse, className)} height={34} viewBox="0 0 24 34" width={24}>
      <rect className={styles.body} height="32.5" rx="11.25" width="22.5" x=".75" y=".75" />
      <path data-on={button === "left" ? "" : undefined} d="M11.4 3.02A9 9 0 0 0 3 12v2.1A1.4 1.4 0 0 0 4.4 15.5H10a1.4 1.4 0 0 0 1.4-1.4z" />
      <path data-on={button === "right" ? "" : undefined} d="M12.6 3.02A9 9 0 0 1 21 12v2.1a1.4 1.4 0 0 1-1.4 1.4H14a1.4 1.4 0 0 1-1.4-1.4z" />
      <rect className={styles.wheel} height="6" rx="1.8" width="3.6" x="10.2" y="6.8" />
    </svg>
    <span className="vh">{button === "left" ? "Left click" : "Right click"}</span>
  </>;
}
