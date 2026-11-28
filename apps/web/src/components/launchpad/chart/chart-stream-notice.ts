import type { ChartStreamStatus } from "./chart-stream";

/** A stream's status as a chart shows it: `starting` is a new stream that has not streamed yet. */
export type ChartNoticeStatus = ChartStreamStatus | "starting";

const STREAM_TEXT: Readonly<Record<ChartNoticeStatus, string | null>> = {
  starting: null,
  streaming: null,
  paused: null,
  recovering: "Updating price history…",
  reconnecting: "Trade updates delayed.",
  unavailable: "Trade updates delayed.",
  connecting: "Connecting price updates…",
};

export function streamNotice(status: ChartNoticeStatus): string | null {
  return STREAM_TEXT[status];
}

/** How long a new stream may connect and read its first fences before the chart says so. */
export const STREAM_START_GRACE_MS = 5_000;

/**
 * Masks a new stream's start. Its connecting and first fences (each a `recovering`) are its start, not a recovery:
 * a reload or a range switch never flashes a notice while history loads. The mask lifts at the first `streaming`, or
 * after `STREAM_START_GRACE_MS`, when the latest real status shows, so a stale relay still reads as delayed.
 */
export function streamStart(onStatus: (status: ChartNoticeStatus) => void, graceMs = STREAM_START_GRACE_MS) {
  let started = false;
  let latest: ChartStreamStatus = "connecting";
  const timer = setTimeout(() => {
    if (started) return;
    started = true;
    onStatus(latest);
  }, graceMs);
  return {
    status(next: ChartStreamStatus): void {
      latest = next;
      if (next === "streaming") {
        started = true;
        clearTimeout(timer);
      }
      onStatus(!started && (next === "connecting" || next === "recovering") ? "starting" : next);
    },
    stop(): void {
      clearTimeout(timer);
    },
  };
}
