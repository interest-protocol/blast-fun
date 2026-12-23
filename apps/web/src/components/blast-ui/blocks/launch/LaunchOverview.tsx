import type { ReactNode } from "react";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./LaunchOverview.module.css";

type Props = { loading: true } | {
  loading?: false;
  opening: ReactNode;
  graduation: ReactNode;
  required: ReactNode;
};

/** Launch market caps and required funds. The form supplies formatted amounts and their units. */
export function LaunchOverview(props: Readonly<Props>) {
  return props.loading ? (
    <OverviewFigures loading figures={[["Opening MCap", null], ["Graduation MCap", null], ["Required", null]]} />
  ) : (
    <OverviewFigures label="Launch overview" figures={[["Opening MCap", props.opening], ["Graduation MCap", props.graduation], ["Required", props.required]]} />
  );
}

type Figure = readonly [label: string, value: ReactNode];

/** The three figures at the top of a creation form: a coin launch's or a presale's. */
export function OverviewFigures({ label, figures, loading }: Readonly<{ label?: string; figures: readonly [Figure, Figure, Figure]; loading?: boolean }>) {
  return (
    <dl className={styles.summary} aria-label={label}>
      {figures.map(([name, value]) => (
        <div key={name}>
          <dt>{loading ? <SkeletonText>{name}</SkeletonText> : name}</dt>
          <dd>{loading ? <SkeletonText>000.00</SkeletonText> : value}</dd>
        </div>
      ))}
    </dl>
  );
}
