import type { TestContext } from "node:test";

import { installTransactionDelay } from "#web/components/social/transaction-delay.ts";

/** Switches the trader's countdown on; it runs out at once, after `during` its nth. Lists what each one was for. */
export function countdowns(t: TestContext, during?: (nth: number) => void): readonly string[] {
  const counted: string[] = [];
  t.after(installTransactionDelay(true, (request) => {
    if (!request) return;
    counted.push(request.action);
    during?.(counted.length);
    queueMicrotask(request.proceed);
  }, () => undefined, new AbortController().signal));
  return counted;
}

/** The same on a page with nothing but a keyboard, for tests without a DOM. */
export function countdownOn(t: TestContext, during?: (nth: number) => void) {
  const page = Object.assign(new EventTarget(), { location: { href: "https://blast.test/" } });
  const { window: windowBefore, document: documentBefore } = globalThis;
  Object.assign(globalThis, { window: page, document: Object.assign(new EventTarget(), { hidden: false }) });
  const counted = countdowns(t, during);
  t.after(() => { Object.assign(globalThis, { window: windowBefore, document: documentBefore }); });
  return {
    counted,
    /** Presses Escape. True when the form behind hears it, because there was nothing to stop. */
    escape: () => page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" })),
  };
}
