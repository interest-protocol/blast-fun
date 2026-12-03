import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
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
