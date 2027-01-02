import type { MarketEventSource } from "./market-stream-hub.ts";

type StreamEvent = { data?: string };

export type PaceClock = Readonly<{
  now: () => number;
  visible: () => boolean;
  beforePaint: (run: () => void) => () => void;
  /** Once what the current task changed is on the screen. `inFrame`: the task runs just before a paint. */
  afterPaint: (run: () => void, inFrame: boolean) => () => void;
  /** Runs at each change of `visible`, until stopped. */
  onVisibilityChange: (run: () => void) => () => void;
  schedule: (run: () => void, ms: number) => () => void;
}>;

/** An update that fits in a frame costs the reader nothing. */
const FRAME_MS = 17;
/** After a longer one the page has this many times its length to draw and answer the finger, at most a second. */
const REST = 2;
const MOST_REST_MS = 1_000;

/** What moves a page while it is open. Anything else (a fence, a heartbeat, an answer, an end) is told at once, after what came before it. */
const WAITS: ReadonlySet<string> = new Set(["market", "stats", "coin_tape", "tape", "trade_cue", "prices", "discovery", "home_rank", "home_lane", "hint"]);

let ends: Set<() => void> | null = null;
/** The open sources, each by what tells all it holds now. */
const open = new Set<() => void>();
let heard: (() => void)[] = [];

/** While a batch is told, `run` waits for its end, once however often it is asked for. False outside one. */
export function atBatchEnd(run: () => void): boolean {
  ends?.add(run);
  return ends !== null;
}

/** Tell now what has landed and waits. For a deadline: what it waits for may be here already. */
export function tellLanded(): void {
  for (const tell of [...open]) tell();
}

/** Once what has landed by now is told to the page. */
export function afterTold(run: () => void): void {
  heard.push(run);
}

function guarded(run: () => void): void {
  try {
    run();
  } catch (error) {
    reportError(error);
  }
}

function batch(run: () => void): void {
  const waiting = ends = new Set();
  run();
  for (const end of waiting) guarded(end);
  ends = null;
  const told = heard;
  heard = [];
  for (const run of told) guarded(run);
}

/**
 * The tab's stream, told to the page in batches: all that landed since the last one, in its order, before the next
 * paint. However many trades land, the page is drawn once a frame, and a phone that needs longer for an update gets
 * time between two. Nothing is left out. A hidden page draws nothing, so it is told at once, what waits included.
 */
export function pacedSource(source: MarketEventSource, clock: PaceClock): MarketEventSource {
  const listeners = new Map<string, ((event: StreamEvent) => void)[]>();
  let queue: { type: string; event: StreamEvent }[] = [];
  let cancel: (() => void) | null = null;
  let resting = false;
  let closed = false;

  const next = () => {
    cancel = null;
    resting = false;
    if (queue.length) cancel = clock.beforePaint(tellInFrame);
  };
  const rest = (startedAt: number, inFrame: boolean) => {
    resting = true;
    cancel = clock.afterPaint(() => {
      const over = clock.now() - startedAt - FRAME_MS;
      if (over <= 0) next();
      else cancel = clock.schedule(next, Math.min(MOST_REST_MS, over * REST));
    }, inFrame);
  };
  const stop = () => {
    cancel?.();
    cancel = null;
    resting = false;
  };
  function tell(inFrame = false): void {
    stop();
    const events = queue;
    queue = [];
    const startedAt = clock.now();
    batch(() => {
      for (const { type, event } of events) {
        for (const listener of listeners.get(type) ?? []) if (!closed) guarded(() => listener(event));
      }
    });
    if (!closed && clock.visible()) rest(startedAt, inFrame);
  }
  const tellInFrame = () => tell(true);
  const tellWaiting = () => { if (queue.length) tell(); };
  open.add(tellWaiting);
  // Time spent in the background is no time the page took to draw.
  const unwatch = clock.onVisibilityChange(() => {
    if (clock.visible()) return;
    stop();
    tellWaiting();
  });

  return {
    addEventListener(type, listener) {
      const known = listeners.get(type);
      if (known) { known.push(listener); return; }
      listeners.set(type, [listener]);
      source.addEventListener(type, (event) => {
        if (closed) return;
        queue.push({ type, event });
        if (!WAITS.has(type) || !clock.visible()) tell();
        else if (!resting && !cancel) cancel = clock.beforePaint(tellInFrame);
      });
    },
    close(failed) {
      closed = true;
      open.delete(tellWaiting);
      unwatch();
      stop();
      queue = [];
      source.close(failed);
    },
    send: (text) => source.send(text),
  };
}

export const browserPace: PaceClock = {
  now: () => performance.now(),
  visible: () => document.visibilityState === "visible",
  beforePaint: (run) => {
    const frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  },
  afterPaint: (run, inFrame) => {
    let timer = 0;
    if (inFrame) {
      timer = window.setTimeout(run, 0);
      return () => window.clearTimeout(timer);
    }
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(run, 0); });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  },
  schedule: (run, ms) => {
    const timer = window.setTimeout(run, ms);
    return () => window.clearTimeout(timer);
  },
  onVisibilityChange: (run) => {
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  },
};
