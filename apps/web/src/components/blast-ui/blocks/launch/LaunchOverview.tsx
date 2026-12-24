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
  if (props.loading) return <MarketCapPath loading figures={[["Start MCap", null], ["Graduates at", null], ["Pool opens at", null]]} poolPrice={null} />;
  return <MarketCapPath figures={[["Start MCap", props.opening], ["Graduates at", props.graduation], ["Pool opens at", props.pool]]} poolPrice={props.poolPrice} />;
}

type Figure = readonly [label: string, value: ReactNode];

/** The largest figures of a creation form, a coin's or a presale's: its market caps as steps, one after another, then how the price itself moves into the pool. */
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
      <FactRows rows={[{ label: "Pool price", value: poolPrice && <PoolPriceValue {...poolPrice} /> }]} waiting={loading} />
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
