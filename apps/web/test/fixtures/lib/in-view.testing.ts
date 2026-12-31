import type { TestContext } from "node:test";

/** Every row is in view: only those are ever asked about. */
export function allInView(t: TestContext) {
  t.mock.property(globalThis, "IntersectionObserver", class extends IntersectionObserver {
    readonly report: IntersectionObserverCallback;
    constructor(report: IntersectionObserverCallback) { super(report); this.report = report; }
    override observe(target: Element) { queueMicrotask(() => this.report([{ target, isIntersecting: true } as IntersectionObserverEntry], this)); }
  });
}
