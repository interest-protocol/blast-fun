import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useShellAction, useShellActions } = await import("./shell-actions");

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

/** The menu bar answers before the search window has mounted, longer on a slow computer. */
for (const [what, next, opens] of [
  ["opens once the window is there", null, ["people"]],
  ["is let go when the person presses elsewhere first", new Event("pointerdown"), []],
  ["waits through the repeats of a held Enter", new KeyboardEvent("keydown", { key: "Enter", repeat: true }), ["people"]],
] as const) test(`a press on Search before its window has mounted ${what}`, async () => {
  const opened: (string | undefined)[] = [];
  let run: ReturnType<typeof useShellActions> = () => false;
  function Sheet() {
    useShellAction("openSearch", (topic) => opened.push(topic));
    return null;
  }
  function Bar() {
    run = useShellActions();
    return null;
  }
  const root = createRoot(document.createElement("div") as unknown as Element);
  const draw = (sheet: boolean) => act(async () => root.render(<ShellActionsProvider><Bar />{sheet ? <Sheet /> : null}</ShellActionsProvider>));
  await draw(false);
  assert.equal(run("openSearch", "people"), false);
  if (next) window.dispatchEvent(next);
  await draw(true);
  assert.deepEqual(opened, opens);
  await draw(false);
  await draw(true);
  assert.deepEqual(opened, opens, "it opens once");
  await act(async () => root.unmount());
});
