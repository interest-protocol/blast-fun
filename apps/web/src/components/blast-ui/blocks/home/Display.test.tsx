import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellActionsProvider, useDisplayFromMenu } = await import("../../shell-actions.tsx");
const { DisplayMenu } = await import("./Display.tsx");

/** Home draws Display from its phone tree or its desktop tree, so a turned phone mounts it again while it is open. */
test("Display keeps its Back through a turn of the phone, and has none when a desktop opened it", async () => {
  let phone = true;
  const listeners = new Set<() => void>();
  window.matchMedia = ((media: string) => ({
    media, get matches() { return media.includes("max-width") && phone; },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  let openFromMenu = () => undefined as void;
  let openFromDesktop = () => undefined as void;
  function Home() {
    const [open, setOpen] = useState(false);
    const [, setFromMenu] = useDisplayFromMenu();
    openFromMenu = () => { setFromMenu(true); setOpen(true); };
    openFromDesktop = () => setOpen(true);
    return <DisplayMenu key={phone ? "phone" : "desktop"} settings={{ open, setOpen, focus: false, setFocus: () => undefined }} />;
  }
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host as unknown as Element);
  const draw = () => act(async () => root.render(<ShellActionsProvider><Home key="home" /></ShellActionsProvider>));
  const turn = async (next: boolean) => {
    await act(async () => {
      phone = next;
      for (const listener of listeners) listener();
    });
    await draw();
  };
  const button = (name: string) => document.querySelector<HTMLElement>(`[role="dialog"] [aria-label="${name}"]`);
  await draw();
  await act(async () => openFromMenu());
  assert.ok(button("Back"), "opened from the menu");
  await turn(false);
  assert.equal(button("Back"), null, "a desktop has no Profile menu to go back to");
  await turn(true);
  assert.ok(button("Back"), "the phone turned back");
  await act(async () => button("Close")!.click());
  await turn(false);
  await act(async () => openFromDesktop());
  await turn(true);
  assert.ok(button("Close"), "still open");
  assert.equal(button("Back"), null, "a window narrowed over it");
  await act(async () => root.unmount());
});
