import {
  isContinuousLinear,
  type PublicVesting,
  type VestingTerms,
} from "@blast/core/modules/vesting/model.ts";

export const MAX_DATE_MS = 8_640_000_000_000_000n;

export function vestingScheduleLabel(terms: VestingTerms): string {
  if (isContinuousLinear(terms)) return "Linear vesting";
  return terms.kind === "checkpoints"
    ? "Checkpoint vesting"
    : "Stepped vesting";
}
export function vestingDate(value: bigint | string): string {
  const ms = BigInt(value);
  if (ms > MAX_DATE_MS) return `Unix ${ms} ms`;
  return new Date(Number(ms))
    .toISOString()
    .replace("T", " ")
    .replace(/:00\.000Z$/, " UTC")
    .replace(".000Z", " UTC")
    .replace(/Z$/, " UTC");
}
export function scheduleBounds(
  terms: VestingTerms,
): readonly [bigint, bigint] | null {
  if (terms.kind === "checkpoints") {
    if (!terms.checkpoints) return null;
    return [
      BigInt(terms.checkpoints[0]!.timestamp_ms),
      BigInt(terms.checkpoints.at(-1)!.timestamp_ms),
    ];
  }
  const start = BigInt(terms.start_ms);
  return [start, start + BigInt(terms.period_ms) * BigInt(terms.periods)];
}
export function releaseInterval(ms: string): string {
  const value = BigInt(ms);
  for (const [size, unit] of [
    [86400000n, "day"],
    [3600000n, "hour"],
    [60000n, "minute"],
    [1000n, "second"],
  ] as const) {
    if (value % size === 0n) {
      const count = value / size;
      return `${count} ${unit}${count === 1n ? "" : "s"}`;
    }
  }
  return `${value} ms`;
}

export function singleLinearRelease(terms: Extract<VestingTerms, { kind: "linear" }>, total: string): boolean {
  const count = BigInt(terms.periods);
  return count === 1n || BigInt(total) === 1n || BigInt(terms.cliff_ms) === count * BigInt(terms.period_ms);
}

/** Classify the original contract, even when a longer schedule has just one payment left. */
export function oneTimeRelease({ terms, total }: Pick<PublicVesting, "terms" | "total">): bigint | null {
  const single = terms.kind === "linear"
    ? singleLinearRelease(terms, total)
    : terms.checkpoints?.length === 1;
  return single ? scheduleBounds(terms)?.[1] ?? null : null;
}

const releaseDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

export function unlockDate(ms: bigint) {
  if (ms > MAX_DATE_MS) return { day: vestingDate(ms), clock: "" };
  const date = new Date(Number(ms));
  const clock = date.toISOString().split("T")[1]!.replace(/:00\.000Z$/, "").replace(/(?:\.000)?Z$/, "");
  return { day: releaseDay.format(date), clock: clock + " UTC" };
}

/** Only promise a repeating payout when every step actually unlocks tokens. */
export function scheduleCadence({ terms, total }: Pick<PublicVesting, "terms" | "total">): string {
  if (oneTimeRelease({ terms, total }) !== null) return "Single release";
  if (terms.kind === "linear") {
    if (isContinuousLinear(terms)) return "Continuous";
    const count = BigInt(terms.periods);
    const interval = releaseInterval(terms.period_ms);
    if (BigInt(terms.cliff_ms) > BigInt(terms.period_ms) || BigInt(total) < count)
      return `Step length · ${interval}`;
    return `Every ${interval}`;
  }
  const points = terms.checkpoints;
  if (!points || points.length < 3) return "Custom dates";
  const first = BigInt(points[0]!.timestamp_ms);
  const step = BigInt(points[1]!.timestamp_ms) - first;
  const regular = step > 0n && points.every(
    (point, index) => BigInt(point.timestamp_ms) === first + step * BigInt(index),
  );
  return regular ? `Every ${releaseInterval(String(step))}` : "Custom dates";
}
