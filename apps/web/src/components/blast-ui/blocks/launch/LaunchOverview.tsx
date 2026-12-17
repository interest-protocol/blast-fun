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
  const values = props.loading ? null : [props.opening, props.graduation, props.required];
  return (
    <dl className={styles.summary} aria-label={props.loading ? undefined : "Launch overview"}>
      {["Opening MCap", "Graduation MCap", "Required"].map((label, index) => (
        <div key={label}>
          <dt>{props.loading ? <SkeletonText>{label}</SkeletonText> : label}</dt>
          <dd>{values ? values[index] : <SkeletonText>000.00</SkeletonText>}</dd>
        </div>
      ))}
    </dl>
  );
}
