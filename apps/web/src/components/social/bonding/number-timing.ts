export type NumberTiming = Readonly<{ pending: boolean; asOf?: number | null; maxAgeMs?: number }>;

export function numberTiming(timing: NumberTiming | undefined) {
  return {
    "data-timing-state": timing && (timing.pending ? "pending" : "settled"),
    "data-timing-as-of": timing?.asOf ?? undefined,
    "data-timing-max-age-ms": timing?.maxAgeMs,
  };
}
