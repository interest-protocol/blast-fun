import type { ReactNode } from "react";
import { FactRows } from "../../kit/TransactionForm.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./LaunchOverview.module.css";

/** `supply` and `why` go together: the share that leaves the supply as the pool opens, and what that does to the market cap. */
export type PoolPrice = Readonly<{ price: string; lower?: boolean } & ({ supply: string; why: string } | { supply?: never; why?: never })>;

type Props = { loading: true } | {
  loading?: false;
  opening: ReactNode;
  graduation: ReactNode;
  pool: ReactNode;
  /** How the price itself moves into the pool; null when it cannot be worked out. */
  poolPrice: PoolPrice | null;
};

/** The market caps a launch goes through, in order: its first trade, its graduation, and its pool. The form supplies the amounts and their units. */
export function LaunchOverview(props: Readonly<Props>) {
  return (
    <div className={styles.path}>
      {props.loading
        ? <OverviewFigures loading path figures={[["Start MCap", null], ["Graduates at", null], ["Pool opens at", null]]} />
        : <OverviewFigures label="Market cap" path figures={[["Start MCap", props.opening], ["Graduates at", props.graduation], ["Pool opens at", props.pool]]} />}
      <FactRows rows={[{ label: "Pool price", value: props.loading || !props.poolPrice ? null : <PoolPriceValue {...props.poolPrice} /> }]} waiting={props.loading} />
    </div>
  );
}

/** "Same · 21% burned". Only a lower price is a warning. Hover or a tap says why the market cap moves. */
function PoolPriceValue({ price, lower, supply, why }: PoolPrice) {
  const move = <span data-lower={lower || undefined}>{price}</span>;
  if (!why) return <span className={styles.move}>{move}</span>;
  return (
    <KitPopover>
      <KitPopoverTrigger className={styles.move} openOnHover aria-description={why}>{move} · {supply}</KitPopoverTrigger>
      <KitPopoverNote side="bottom">{why}</KitPopoverNote>
    </KitPopover>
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
