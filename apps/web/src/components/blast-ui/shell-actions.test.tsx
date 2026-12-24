import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useBackToProfileMenu, useOpenFromProfileMenu, useShellAction, useShellActions } = await import("./shell-actions");

/**
 * Home mounts its phone and desktop trees together until the width is known, and both register `openQuickBuy`.
 * When the desktop tree leaves, the phone's handler must run again (it used to leave no handler at all).
 */
test("a registration that leaves hands the action back to the one before it", async () => {
  const ran: string[] = [];
  let run: ReturnType<typeof useShellActions> = () => false;
  function Opener({ name }: Readonly<{ name: string }>) {
    useShellAction("openQuickBuy", () => ran.push(name));
    return null;
  }
  function Runner() {
    run = useShellActions();
    return null;
  }
  const root = createRoot(document.createElement("div") as unknown as Element);
  const draw = (desktop: boolean) =>
    act(async () => root.render(<ShellActionsProvider><Opener name="phone" />{desktop ? <Opener name="desktop" /> : null}<Runner /></ShellActionsProvider>));

  await draw(true);
  run("openQuickBuy");
  await draw(false);
  assert.equal(run("openQuickBuy"), true);
  await act(async () => root.unmount());
  assert.deepEqual(ran, ["desktop", "phone"]);
  assert.equal(run("openQuickBuy"), false, "nothing runs once every registration has left");
});

/**
 * Quick Buy's "Sign in again" signs out, then opens sign-in from an effect once the signed-out viewer renders.
 * The sheet ignores an open while it sees a session, so its handler must be the one from that same render,
 * even when the caller's effect runs first in the commit.
 */
test("an action run from an effect reaches the handler from the same render", async () => {
  let opened = 0;
  function Sheet({ signedIn }: Readonly<{ signedIn: boolean }>) {
    useShellAction("openSignIn", () => {
      if (!signedIn) opened += 1;
    });
    return null;
  }
  function Caller({ signedIn }: Readonly<{ signedIn: boolean }>) {
    const run = useShellActions();
    useEffect(() => {
      if (!signedIn) run("openSignIn");
    }, [signedIn, run]);
    return null;
  }
  const root = createRoot(document.createElement("div") as unknown as Element);
  const draw = (signedIn: boolean) =>
    act(async () => root.render(<ShellActionsProvider><Caller signedIn={signedIn} /><Sheet signedIn={signedIn} /></ShellActionsProvider>));

  await draw(true);
  await draw(false);
  assert.equal(opened, 1, "the open lands on the signed-out sheet");
  await act(async () => root.unmount());
});

/** Display also opens from a desktop's tabs, so Back must follow who opened the sheet, not only the width. */
test("a sheet offers Back only while the phone's Profile menu is what opened it", async () => {
  let phone = true;
  const listeners = new Set<() => void>();
  window.matchMedia = (() => ({
    get matches() { return phone; },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  const turn = (next: boolean) => act(async () => {
    phone = next;
    for (const listener of listeners) listener();
  });
  let back: (() => void) | undefined;
  let openFromMenu: ReturnType<typeof useOpenFromProfileMenu> = () => undefined;
  function Sheet() {
    back = useBackToProfileMenu(() => undefined);
    openFromMenu = useOpenFromProfileMenu();
    return null;
  }
  const root = createRoot(document.createElement("div") as unknown as Element);
  await act(async () => root.render(<ShellActionsProvider><Sheet /></ShellActionsProvider>));
  assert.equal(back, undefined, "nothing opened it from the menu");
  await act(async () => openFromMenu(() => undefined));
  assert.ok(back, "the menu opened it");
  await turn(false);
  assert.equal(back, undefined, "a desktop has no Profile menu to go back to");
  await turn(true);
  assert.equal(back, undefined, "a window narrowed over a sheet did not open it from the menu");
  await act(async () => root.unmount());
});
