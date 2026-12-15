"use client";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import {
  isContinuousLinear,
  type PublicVesting,
} from "@blast/core/modules/vesting/model.ts";
import { MAX_DATE_MS, scheduleBounds, singleLinearRelease, vestingDate } from "#web/lib/vesting/schedule-display.ts";
import { vestingPlot } from "#web/lib/vesting/vesting-plot.ts";
import { createContext, useContext, type ReactNode } from "react";
import styles from "#web/components/blast-ui/blocks/vesting/Vesting.module.css";

// The app and catalog provide the same TradingView adapter at their route boundaries.
export type ChartProps =
  | { schedule: PublicVesting; now: bigint }
  | { preview: NonNullable<ReturnType<typeof previewData>>; stepped: boolean };

export const VestingRenderer = createContext<((props: ChartProps) => ReactNode) | null>(null);

export function ChartSlot(props: ChartProps) {
  const render = useContext(VestingRenderer);
  return render?.(props) ?? null;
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

function previewData(schedule: Pick<PublicVesting, "terms" | "total">) {
  const range = scheduleBounds(schedule.terms);
  const points = vestingPlot(schedule);
  if (!range || !points) return null;
  const total = BigInt(schedule.total) || 1n;
  const duration = range[1] - range[0] || 1n;
  return {
    projection: points.map((point) => ({
      x: Number(((point.time - range[0]) * 1_000_000n) / duration) / 1_000_000,
      y: Number((point.amount * 1_000_000n) / total) / 1_000_000,
    })),
    unlocked: [],
    current: null,
    next: null,
  };
}
