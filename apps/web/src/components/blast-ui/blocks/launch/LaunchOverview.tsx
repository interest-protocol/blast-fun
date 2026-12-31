import type { ReactNode } from "react";
import { FactRows } from "../../kit/TransactionForm.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./LaunchOverview.module.css";

/** How the price itself moves as the pool opens: "Same", "9% higher", or "9% lower", which alone is a warning. */
export type PoolPrice = Readonly<{ price: string; lower?: boolean }>;

type Props = { loading: true } | {
  loading?: false;
  opening: ReactNode;
  graduation: ReactNode;
  pool: ReactNode;
  /** Null when it cannot be worked out. */
  poolPrice: PoolPrice | null;
};

/** The market caps a launch goes through, in order: its first trade, its graduation, and its pool. The form supplies the amounts and their units. */
export function LaunchOverview(props: Readonly<Props>) {
  if (props.loading) return <MarketCapPath loading figures={[["Start MCap", null], ["Graduates at", null], ["Pool opens at", null]]} poolPrice={null} />;
  return <MarketCapPath figures={[["Start MCap", props.opening], ["Graduates at", props.graduation], ["Pool opens at", props.pool]]} poolPrice={props.poolPrice} />;
}

type Figure = readonly [label: string, value: ReactNode];

/**
 * A creation form's market caps, a coin's or a presale's, as steps one after another, then how the price itself moves into the pool.
 * Every step has its place also when two are equal, so the form never changes shape with the figures (owner ruling 2026-12-28).
 */
export function MarketCapPath({ figures, poolPrice, loading }: Readonly<{ figures: readonly Figure[]; poolPrice: PoolPrice | null; loading?: boolean }>) {
  return (
    <div className={styles.path}>
      <dl className={styles.summary} aria-label={loading ? undefined : "Market cap"}>
        {figures.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{loading ? <SkeletonText>000.00</SkeletonText> : value}</dd>
          </div>
        ))}
      </dl>
      <FactRows rows={[{ label: "Pool price", value: poolPrice?.price, tone: poolPrice?.lower ? "warn" : undefined }]} waiting={loading} />
    </div>
  );
}
