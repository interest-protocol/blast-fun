"use client";
import { createContext, type ReactNode } from "react";
import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { scheduleBounds } from "#web/lib/vesting/schedule-display.ts";
import { vestingPlot } from "#web/lib/vesting/vesting-plot.ts";

// The app and catalog provide the same TradingView adapter at their route boundaries.
export type ChartProps =
  | { schedule: PublicVesting; now: bigint }
  | { preview: NonNullable<ReturnType<typeof previewData>>; stepped: boolean };

export const VestingRenderer = createContext<((props: ChartProps) => ReactNode) | null>(null);

export function previewData(schedule: Pick<PublicVesting, "terms" | "total">) {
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
