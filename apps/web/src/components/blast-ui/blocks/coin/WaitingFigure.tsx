"use client";

import { useEffect, useState } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./WaitingFigure.module.css";

/** A wait this long is an outage: the figure says it has no answer instead of promising one. */
const WAIT_LIMIT_MS = 15_000;

/** A figure the page has no answer for. */
export function MissingFigure() {
  return <><span aria-hidden="true">{NO_VALUE}</span><span className="sr">No figure</span></>;
}

/** A figure on its way: a skeleton as wide as `sample`, and a dash in the same space once the wait is too long. `label` speaks the wait. */
export function WaitingFigure({ sample, label }: Readonly<{ sample: string; label?: string }>) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), WAIT_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (late) return <span className={styles.late}><span aria-hidden="true" className={styles.size}>{sample}</span><MissingFigure /></span>;
  return <><SkeletonText>{sample}</SkeletonText>{label && <span className="sr">{label}</span>}</>;
}
