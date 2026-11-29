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
 * Masks a stream's start. Its connecting and first fences (each a `recovering`) are its start, not a recovery:
 * a reload, a range switch or a return to the tab never flashes a notice while history loads. The mask lifts at the
 * first `streaming`, or after `graceMs`, when the latest real status shows, so a stale relay still reads as delayed.
 * A `paused` stream (a hidden tab) starts again when it resumes.
 */
export function streamStart(onStatus: (status: ChartNoticeStatus) => void, graceMs = STREAM_START_GRACE_MS) {
  let started = false;
  let latest: ChartStreamStatus = "connecting";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const grace = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      started = true;
      onStatus(latest);
    }, graceMs);
  };
  grace();
  return {
    status(next: ChartStreamStatus): void {
      latest = next;
      if (next === "paused") {
        started = false;
        clearTimeout(timer);
        timer = undefined;
      } else if (!started && timer === undefined) grace();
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
