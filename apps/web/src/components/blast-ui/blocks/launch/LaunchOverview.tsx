import type { ReactNode } from "react";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./LaunchOverview.module.css";

type Props = { loading: true } | {
  loading?: false;
  opening: ReactNode;
  graduation: ReactNode;
  pool: ReactNode;
};

/** The market caps a launch goes through, in order: its first trade, its graduation, and its pool. The form supplies the amounts and their units. */
export function LaunchOverview(props: Readonly<Props>) {
  return props.loading ? (
    <OverviewFigures loading path figures={[["Start MCap", null], ["Graduates at", null], ["Pool opens at", null]]} />
  ) : (
    <OverviewFigures label="Market cap" path figures={[["Start MCap", props.opening], ["Graduates at", props.graduation], ["Pool opens at", props.pool]]} />
  );
}

type Figure = readonly [label: string, value: ReactNode];

/** The three figures at the top of a creation form: a coin launch's or a presale's. `path` draws them as steps, one after another. */
export function OverviewFigures({ label, figures, loading, path }: Readonly<{ label?: string; figures: readonly [Figure, Figure, Figure]; loading?: boolean; path?: boolean }>) {
  return (
    <dl className={styles.summary} aria-label={label} data-path={path}>
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{loading ? <SkeletonText>{name}</SkeletonText> : name}</dt>
          <dd>{loading ? <SkeletonText>000.00</SkeletonText> : value}</dd>
        </div>
      ))}
    </dl>
  );
}
