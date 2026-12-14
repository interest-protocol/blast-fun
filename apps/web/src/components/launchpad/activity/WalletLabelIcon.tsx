import type { WalletLabel } from "./wallet-labels";
import styles from "./WalletLabelIcon.module.css";

/** Smart Money is a design asset only until the index supplies a classification. */
export function WalletLabelIcon({ label }: Readonly<{ label: WalletLabel | "smart-money" }>) {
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
      {label === "smart-money" && <>
        <path d="m2 9 5-6h10l5 6-10 12L2 9Zm0 0h20M7 3l5 18 5-18" />
      </>}
    </svg>}
  </span>;
}
