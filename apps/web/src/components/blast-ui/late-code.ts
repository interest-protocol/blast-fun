import { createElement, lazy, type ComponentType } from "react";

import { answerInTime } from "#web/lib/answer-in-time.ts";
import { isLostCode } from "#web/lib/lost-code.ts";
import { PartFailed, WindowFailed, type Closing } from "./LateParts.tsx";

/** For a first request that neither arrives nor fails: longer than a slow line needs, as a stalled one never ends by itself. */
const FIRST_PATIENCE_MS = 60_000;
/** From the first failure: longer than a tunnel or a lift, short enough that nobody watches an empty place for long. */
const PATIENCE_MS = 15_000;
/** A part nobody waits for, such as an alert, has longer. */
const QUIET_PATIENCE_MS = 10 * 60_000;
const TOO_LONG = "A part of the page took too long to load.";
const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 30_000;

/** Until the browser says it is online again, or `ms` have passed: some phones never say it. */
function connection(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });
}

/**
 * The code `load` imports, asked for again while the connection is away. The first request has `firstMs`, enough for
 * a slow line. From the first failure on, `patienceMs` is all there is, for a request that hangs too. One that hangs is
 * not asked for again: the browser would answer with the same request, so only a reload brings it.
 */
export async function lateCode<Code>(load: () => Promise<Code>, patienceMs = PATIENCE_MS, firstMs = FIRST_PATIENCE_MS): Promise<Code> {
  try {
    return await answerInTime(load, firstMs, TOO_LONG);
  } catch (error) {
    if (typeof window === "undefined" || !isLostCode(error)) throw error;
    let over = false;
    const again = async (): Promise<Code> => {
      let last = error;
      for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
        await connection(wait);
        if (over) throw last;
        try {
          return await load();
        } catch (failure) {
          if (!isLostCode(failure)) throw failure;
          last = failure;
        }
      }
    };
    return answerInTime(again, patienceMs, TOO_LONG).finally(() => { over = true; });
  }
}

/**
 * A component whose code loads after the page can already be read, or `failed` once `lateCode` gave up.
 *
 * React keeps a failed `lazy` or `dynamic` for good and throws it at each draw, so one small file lost with the
 * connection would replace the whole page with its error, and Try again there could never bring the page back. Here
 * the failure stays in the part's own place.
 */
export function latePart<Props>(load: () => Promise<ComponentType<Props>>, failed: ComponentType<Props>): Promise<ComponentType<Props>> {
  const read = failed === nothing ? lateCode(load, QUIET_PATIENCE_MS, QUIET_PATIENCE_MS) : lateCode(load);
  return read.catch((error: unknown) => {
    console.error("A part of the page did not load", error);
    return failed;
  });
}

/** `lazy` with `latePart`. A part the server draws too stays a `dynamic`, whose scripts the page names. */
export function lateLazy<Props>(load: () => Promise<ComponentType<Props>>, failed: ComponentType<Props>) {
  return lazy(() => latePart(load, failed).then((Part) => ({ default: Part as ComponentType<Props> })));
}

/** What stands where the part called `name` would. `className` keeps its room. */
export function partFailed(name: string, className?: string) {
  return function FailedPart() {
    return createElement(PartFailed, { name, className });
  };
}

/** For a window or a helper without a place on the page, called `name`: a toast says it, and what waited for it closes. */
export function windowFailed(name: string) {
  return function FailedWindow(props: object) {
    return createElement(WindowFailed, { ...props as Closing, name });
  };
}

/** For an extra nobody asked for by hand: it is left out. */
export function nothing() {
  return null;
}
