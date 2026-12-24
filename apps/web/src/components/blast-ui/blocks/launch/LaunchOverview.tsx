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
  const move = props.loading ? null : props.poolPrice;
  return (
    <div className={styles.path}>
      {props.loading
        ? <OverviewFigures loading path figures={[["Start MCap", null], ["Graduates at", null], ["Pool opens at", null]]} />
        : <OverviewFigures label="Market cap" path figures={[["Start MCap", props.opening], ["Graduates at", props.graduation], ["Pool opens at", props.pool]]} />}
      <FactRows rows={[{ label: "Pool price", value: move?.price, tone: move?.lower ? "warn" : undefined }]} waiting={props.loading} />
    </div>
  );
}

type Figure = readonly [label: string, value: ReactNode];

/** The three figures at the top of a creation form: a coin launch's or a presale's. `path` draws them as steps, one after another. */
export function OverviewFigures({ label, figures, loading, path }: Readonly<{ label?: string; figures: readonly [Figure, Figure, Figure]; loading?: boolean; path?: boolean }>) {
  return (
    <dl className={styles.summary} aria-label={label} data-path={path}>
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{loading ? <SkeletonText>000.00</SkeletonText> : value}</dd>
        </div>
      ))}
    </dl>
  );
}
