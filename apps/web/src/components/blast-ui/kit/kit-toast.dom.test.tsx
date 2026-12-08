/**
 * Home's kit toast: a failure stays until the trader dismisses it, and a result that lands after
 * Home's dock has gone shows in the shell's toast at once instead of greeting the next visit.
 */
import assert from "node:assert/strict";
import test from "node:test";

import type { ReactElement } from "react";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { toast } = await import("sonner");
const { kitToast } = await import("./kit-toast.tsx");
const { holdKitDock, KIT_TOASTER_ID, LIFE_MS } = await import("./kit-toast-config.ts");

type Live = Readonly<{ duration?: number; toasterId?: string; jsx?: ReactElement<{ action?: { label: string } }> }>;
const live = (id: string | number) => toast.getToasts().find((shown) => shown.id === id) as Live | undefined;

test("on Home a failure stays with a Dismiss pill; a success and a linked failure close on the timer", (t) => {
  t.after(holdKitDock());
  t.after(() => { toast.dismiss(); });

  const failed = live(kitToast({ tone: "err", text: "Sell failed" }, { lg: false }));
  assert.equal(failed?.toasterId, KIT_TOASTER_ID);
  assert.equal(failed?.duration, Infinity);
  assert.equal(failed?.jsx?.props.action?.label, "Dismiss");

  assert.equal(live(kitToast({ text: "Sold" }, { lg: false }))?.duration, LIFE_MS);
  assert.equal(live(kitToast({ tone: "err", text: "Stuck", action: { label: "View", href: "/x" } }, { lg: false }))?.duration, LIFE_MS);
});

test("after Home has gone, the toast goes to the shell's toaster now", (t) => {
  t.after(() => { toast.dismiss(); });

  const shown = live(kitToast({ tone: "err", text: "Sell failed" }, { lg: false }));
  assert.ok(shown, "the toast is shown, not dropped");
  assert.equal(shown.toasterId, undefined);
  assert.equal(shown.duration, Infinity);
});
