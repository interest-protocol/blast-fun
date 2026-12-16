import type { IndexedTradeLabel } from "@blast/core/modules/launchpad-contract/activity.ts";
import styles from "./WalletLabelIcon.module.css";

export function WalletLabelIcon({ label }: Readonly<{ label: IndexedTradeLabel | "deployer" | "smart-money" }>) {
  if (label === "smart-money") return <span className={styles.icon} data-wallet-label={label} aria-hidden="true">
    <svg viewBox="0 0 36 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g fill="currentColor" stroke="var(--bg)" strokeWidth="1.25">
        <path d="M11 5C11 1 5.5 1 5.5 5A4 4 0 0 0 2 10.5a4 4 0 0 0 1.5 7A4.1 4.1 0 0 0 11 19Z" />
        <path d="M11 5c0-4 5.5-4 5.5 0a4 4 0 0 1 3.5 5.5 4 4 0 0 1-1.5 7A4.1 4.1 0 0 1 11 19Z" />
        <path d="M5.5 5q0 2 1.75 2.5M2 10.5q3-1.5 4 1M11 14q-3-.5-3.5 2M16.5 5q0 2-1.75 2.5M20 10.5q-3-1.5-4 1M11 14q3-.5 3.5 2" fill="none" />
      </g>
      <g transform="rotate(-12 26 15)" stroke="var(--bg)">
        <rect x="16" y="9" width="19" height="13" rx="2.5" fill="var(--up)" strokeWidth="1.5" />
        <path d="M19 13.5v-1.75h2M30 19h2v-1.75" strokeWidth="1.25" />
        <ellipse cx="25.5" cy="15.5" rx="3" ry="3.75" fill="var(--bg)" stroke="none" />
        <path d="M25.5 14v3" stroke="var(--up)" strokeWidth="1.5" />
      </g>
    </svg>
    <span className={styles.smartLabel}>Smart Money</span>
  </span>;
  return <span className={styles.icon} data-wallet-label={label} aria-hidden="true">
    {label === "deployer" ? "Dev" : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {label === "whale" && <>
        <path d="M2 12a6 6 0 0 1 11.6-2c1 2.4 3.8 2.9 5.4 1V9c-2-.1-3.5-2-3.5-4 2.1 0 3.5.8 4 2 1-1.6 2-1.9 3-2 0 2-.8 3.4-2 4v2c0 5-4 8-9 8-5.8 0-9.2-2.5-9.5-7Z"/>
        <path d="M2.5 14c2 1 4.5 1 6.5 0M6 11h.2"/>
      </>}
      {label === "sniper" && <>
        <circle cx="12" cy="12" r="8" /><path d="M12 1v6m0 10v6M1 12h6m10 0h6" />
        <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      </>}
    </svg>}
  </span>;
}
