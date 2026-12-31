import { mock } from "node:test";

const nativeTimeout = globalThis.setTimeout;

/** Run real timeout callbacks promptly while keeping their requested delays observable. One of `limit` or longer is the end of somebody's patience, not a wait, and never comes. */
export function fastTimeouts(record: (ms: number) => void = () => undefined, limit = Infinity): void {
  mock.method(globalThis, "setTimeout", ((run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    record(ms ?? 0);
    return (ms ?? 0) >= limit ? nativeTimeout(() => {}, 0) : nativeTimeout(run, 0, ...args);
  }) as typeof setTimeout);
}
