import type { ReactNode } from "react";
import { SkeletonText } from "../../Skeleton.tsx";
import styles from "./TabFigures.module.css";

export type TabFigure = Readonly<{
  label: string;
  /** The label with its explanation, where it needs one. */
  name?: ReactNode;
  /** Null: not known. */
  value: ReactNode;
  tone?: string;
  pending?: boolean;
  /** What the tab is opened for: larger, and on a line of its own where there is little room. */
  lead?: boolean;
}>;

/** What a tab of the coin's table comes to, over its list: a few figures, each under its name. */
export function TabFigures({ figures }: Readonly<{ figures: readonly TabFigure[] }>) {
  return <dl className={styles.figures} data-led={figures.some(({ lead }) => lead) || undefined}>
    {figures.map(({ label, name = label, value, tone, pending, lead }) => <div key={label} data-lead={lead || undefined}>
      <dt>{name}</dt>
      <dd data-tone={tone}>{pending ? <SkeletonText>$1,318</SkeletonText> : value ?? "—"}</dd>
    </div>)}
  </dl>;
}
