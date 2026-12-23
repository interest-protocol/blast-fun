import { useEffect, useState } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

/** A wait this long is an outage: the figure says it has no answer instead of promising one. */
const WAIT_LIMIT_MS = 15_000;

/** A figure the page has no answer for. */
export function MissingFigure() {
  return <><span aria-hidden="true">{NO_VALUE}</span><span className="sr">No figure</span></>;
}

/** A figure on its way: a skeleton as wide as `sample`, so nothing moves when the number lands. */
export function WaitingFigure({ sample }: Readonly<{ sample: string }>) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), WAIT_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (late) return <MissingFigure />;
  return <SkeletonText>{sample}</SkeletonText>;
}
