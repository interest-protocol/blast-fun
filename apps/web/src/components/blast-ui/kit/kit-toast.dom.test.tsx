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
const { holdKitDock, KIT_TOASTER_ID, LIFE_MS, serveShellToast } = await import("./kit-toast-config.ts");

// The shell's region, as its `ToastProvider` serves it: what reached it.
const shell: Array<Readonly<{ id?: string; tone?: string }>> = [];
serveShellToast((_title, options = {}) => { shell.push({ id: options.id, tone: options.tone }); });

type Live = Readonly<{ duration?: number; toasterId?: string; jsx?: ReactElement<{ action?: { label: string } }> }>;
const live = (id: string | number) => toast.getToasts().find((shown) => shown.id === id) as Live | undefined;

test("on Home a failure stays with a Dismiss pill; a success and a linked failure close on the timer", (t) => {
  const release = holdKitDock();
  // Close this test's toasts before the dock leaves, so none moves to the shell.
  t.after(() => { toast.dismiss(); release(); shell.length = 0; });

  const failed = live(kitToast({ tone: "err", text: "Sell failed" }, { lg: false }));
  assert.equal(failed?.toasterId, KIT_TOASTER_ID);
  assert.equal(failed?.duration, Infinity);
  assert.equal(failed?.jsx?.props.action?.label, "Dismiss");

  assert.equal(live(kitToast({ text: "Sold" }, { lg: false }))?.duration, LIFE_MS);
  assert.equal(live(kitToast({ tone: "err", text: "Stuck", action: { label: "View", href: "/x" } }, { lg: false }))?.duration, LIFE_MS);
});

test("after Home has gone, the toast goes to the shell's region now, under its own id", (t) => {
  t.after(() => { toast.dismiss(); shell.length = 0; });

  const id = kitToast({ tone: "err", text: "Sell failed" }, { id: "sell:1", lg: false });
  assert.equal(id, "kit:sell:1", "a kit record with the same id still closing cannot swallow it");
  assert.deepEqual(shell, [{ id: "kit:sell:1", tone: "error" }]);
  assert.equal(live("sell:1"), undefined, "nothing waits in the kit dock for the next visit");
});

test("leaving Home moves a failure still up to the shell; a success just closes", (t) => {
  t.after(() => { toast.dismiss(); shell.length = 0; });
  const release = holdKitDock();
  kitToast({ tone: "err", text: "Sign-out failed" }, { id: "sign-out", lg: false });
  kitToast({ text: "Copied" }, { id: "copied", lg: false });

  release();

  assert.equal(live("sign-out"), undefined, "the kit dock's toast closes with the dock");
  assert.deepEqual(shell, [{ id: "kit:sign-out", tone: "error" }], "only the failure moves");
});

test("a retry's receipt under the same id takes the old failure's hand-off away", (t) => {
  t.after(() => { toast.dismiss(); shell.length = 0; });
  const release = holdKitDock();
  kitToast({ tone: "err", text: "Sell failed" }, { id: "sell:2", lg: false });
  kitToast({ text: "Selling MOON" }, { id: "sell:2", lg: false });

  release();

  assert.deepEqual(shell, [], "no old failure for a sell that is going through");
});

test("back on Home, a retry under the same id closes the failure that moved to the shell", (t) => {
  t.after(() => { toast.dismiss(); shell.length = 0; });
  kitToast({ tone: "err", text: "Buy failed" }, { id: "quick-buy:3", lg: false });
  assert.equal(shell[0]?.id, "kit:quick-buy:3");
  const release = holdKitDock();
  t.after(release);

  // The shell's copy, as the real shell region stores it (this test's shell only records).
  toast.custom(() => <span />, { id: "kit:quick-buy:3" });
  kitToast({ text: "Bought" }, { id: "quick-buy:3", lg: false });

  assert.equal(live("kit:quick-buy:3"), undefined, "the old failure closes");
  assert.ok(live("quick-buy:3"), "the receipt shows");
});

