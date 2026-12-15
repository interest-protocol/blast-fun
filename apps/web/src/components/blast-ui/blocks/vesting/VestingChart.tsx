"use client";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import {
  isContinuousLinear,
  type PublicVesting,
} from "@blast/core/modules/vesting/model.ts";
import { MAX_DATE_MS, scheduleBounds, singleLinearRelease, vestingDate } from "#web/lib/vesting/schedule-display.ts";
import { previewData, VestingRenderer, type ChartProps } from "./vesting-renderer.ts";
import { useContext } from "react";
import styles from "#web/components/blast-ui/blocks/vesting/Vesting.module.css";

export function ChartSlot(props: ChartProps) {
  const render = useContext(VestingRenderer);
  return <>{render?.(props)}</>;
}

export function VestingChart({
  schedule,
}: Readonly<{ schedule: Pick<PublicVesting, "terms" | "total"> }>) {
  const { terms, total } = schedule;
  const single = terms.kind === "linear" && singleLinearRelease(terms, total);
  const continuous = isContinuousLinear(terms) && !single;
  const bounds = scheduleBounds(terms);
  const data = previewData(schedule);
  if (!bounds || !data)
    return (
      <p>
        Unlock dates are unavailable for this schedule, which was created and
        removed in one transaction. Its lifecycle remains public below.
      </p>
    );
  return (
    <>
      <div
        className={styles.chart}
        role="img"
        aria-label={
          continuous
            ? "Linear vesting: tokens unlock continuously over time, with any cliff shown as a jump. Amounts round down to whole atomic units."
            : "Stepped vesting: tokens unlock at each release date. Exact dates and amounts are listed below."
        }
      >
        <ChartSlot
          preview={data}
          stepped={!continuous}
        />
      </div>
      <div className={styles.axis}>
        <AxisDate value={bounds[0]} />
        <AxisDate value={bounds[1]} />
      </div>
    </>
  );
}

function AxisDate({ value }: Readonly<{ value: bigint }>) {
  return value > MAX_DATE_MS
    ? <span>{vestingDate(value)}</span>
    : <DateStamp at={value} plain />;
}
