import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./CoinFacts.module.css";

export type BalanceFact =
  | Readonly<{ status: "ready"; exact: string }>
  | Readonly<{ status: "loading" | "hidden" | "signed-out" }>
  | Readonly<{ status: "unavailable"; retry: (() => void) | null }>;

/**
 * The chosen coin's facts in one row of equal boxes, always open: the exact balance to lock from,
 * its decimals, and its address (a tap copies the full type). Comparable boxes keep one height so a
 * loading or failed balance never moves the boxes beside it.
 */
export function CoinFacts({ symbol, decimals, coinType, balance }: Readonly<{
  symbol: string;
  /** Null when the chain gives no metadata: amounts are whole atomic units. */
  decimals: number | null;
  coinType: string;
  balance: BalanceFact;
}>) {
  return (
    <dl className={styles.facts} aria-label="Coin details">
      <div>
        <dt>Balance</dt>
        <dd><Balance fact={balance} unit={decimals === null ? "atoms" : symbol} /></dd>
      </div>
      <div>
        <dt>Decimals</dt>
        <dd className="num">{decimals === null ? "Unknown" : decimals}</dd>
      </div>
      <div className={styles.address}>
        <dt>Coin address</dt>
        <dd><CopyAddress inline title value={coinType} copyLabel="Copy full coin address" /></dd>
      </div>
    </dl>
  );
}

function Balance({ fact, unit }: Readonly<{ fact: BalanceFact; unit: string }>) {
  switch (fact.status) {
    case "ready": return <b className="num">{fact.exact}{"\u00a0"}<span className="ticker">{unit}</span></b>;
    case "hidden": return <b className="num"><span aria-hidden="true">{HIDDEN_AMOUNT}</span><span className="sr-only">Balance hidden</span></b>;
    case "loading": return <span role="status" aria-label="Loading your balance"><SkeletonText>0.000000 {unit}</SkeletonText></span>;
    case "signed-out": return <span className={styles.muted}>Sign in to see it</span>;
    case "unavailable": return <span role="alert" className={styles.muted}>
      Couldn’t load{" "}
      <KitButton variant="text" size="sm" type="button" disabled={!fact.retry} onClick={fact.retry ?? undefined}>Try again</KitButton>
    </span>;
  }
}

