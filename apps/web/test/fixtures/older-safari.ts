import type { TestContext } from "node:test";

/** Safari 16.4 to 17.3: the browsers we support that have no `AbortSignal.any`. */
export function olderSafari(t: TestContext): void {
  const own = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
  Reflect.deleteProperty(AbortSignal, "any");
  t.after(() => { Object.defineProperty(AbortSignal, "any", own); });
}

/** How many functions listen to `signal`, of those added since. */
export function listenersOf(t: TestContext, signal: AbortSignal): () => number {
  const added = t.mock.method(signal, "addEventListener");
  const removed = t.mock.method(signal, "removeEventListener");
  return () => {
    const gone = new Set(removed.mock.calls.map(call => call.arguments[1]));
    return new Set(added.mock.calls.map(call => call.arguments[1]).filter(listener => !gone.has(listener))).size;
  };
}
