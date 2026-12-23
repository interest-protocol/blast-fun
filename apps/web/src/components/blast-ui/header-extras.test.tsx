import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { HeaderExtrasProvider, useHeaderExtras, usePublishHeaderExtras } from "./header-extras.tsx";

/*
 * The header is the shell's, so what only one page has reaches it from below: Home's buy pill,
 * hotkeys and money, and the coin page's back link. Nothing in the type system says the page took
 * them back when it left, and a stale back link would point off the page you are now on.
 */

function freshTab() {
  const dom = new JSDOM("<div id=\"mount\"></div>", { url: "https://blast.test/", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById("mount")!);
  return { dom, root };
}

/** Stands in for the shell's header: draws whatever the page lent it. */
function Bar() {
  const extras = useHeaderExtras();
  return <div data-bar="">{extras.lead}{extras.soundKey ? <i data-sound-key="">{extras.soundKey}</i> : null}</div>;
}

/** Stands in for a page that lends the bar its back link (a plain node: what it links to is the page's own business). */
function Page({ label, soundKey, onHotkeys }: Readonly<{ label: string; soundKey?: string; onHotkeys?: () => void }>) {
  usePublishHeaderExtras({ buy: null, lead: <span data-back="">{label}</span>, soundKey, onHotkeys });
  return null;
}

function Shell({ children }: Readonly<{ children: ReactNode }>) {
  return <HeaderExtrasProvider><Bar />{children}</HeaderExtrasProvider>;
}

test("the bar draws the back link the page lends it, and loses it when the page goes", async () => {
  const { dom, root } = freshTab();
  const bar = () => dom.window.document.querySelector("[data-bar]")!;

  await act(async () => root.render(<Shell><Page label="Home" /></Shell>));
  assert.equal(bar().querySelector("[data-back]")?.textContent, "Home", "the page's link reaches the bar");

  // The next page has its own somewhere-to-go-back-to; the bar must not keep the old one.
  await act(async () => root.render(<Shell><Page label="Graduated" /></Shell>));
  assert.equal(bar().querySelector("[data-back]")?.textContent, "Graduated", "a second page replaces it");

  await act(async () => root.render(<Shell>{null}</Shell>));
  assert.equal(bar().querySelector("[data-back]"), null, "the bar is empty once the page unmounts");

  await act(async () => root.unmount());
});

test("the dock's Sound shortcut shows only where a page teaches letters", async () => {
  const { dom, root } = freshTab();
  const key = () => dom.window.document.querySelector("[data-sound-key]")?.textContent ?? null;

  await act(async () => root.render(<Shell><Page label="Home" soundKey="m" /></Shell>));
  assert.equal(key(), "m", "the board's letter reaches the dock");

  await act(async () => root.render(<Shell><Page label="Home" /></Shell>));
  assert.equal(key(), null, "a page with no hotkeys leaves the button without a shortcut");

  await act(async () => root.unmount());
});

test("the coin back link and shared settings remain usable together", async () => {
  const { dom, root } = freshTab();
  const fired: string[] = [];
  function Controls() {
    const { onDisplay, onHotkeys } = useHeaderExtras();
    return <><button onClick={onDisplay}>Display</button><button onClick={onHotkeys}>Hotkeys</button></>;
  }
  const settings = { onDisplay: () => fired.push("density"), onHotkeys: () => fired.push("shortcuts") };
  await act(async () => root.render(<HeaderExtrasProvider settings={settings}><Bar /><Controls /><Page label="Coin" /></HeaderExtrasProvider>));
  assert.equal(dom.window.document.querySelector("[data-back]")?.textContent, "Coin");
  for (const button of dom.window.document.querySelectorAll("button")) button.click();
  assert.deepEqual(fired, ["density", "shortcuts"]);

  // Home opens its own Hotkeys once it has loaded.
  const own = () => fired.push("Home's shortcuts");
  await act(async () => root.render(<HeaderExtrasProvider settings={settings}><Bar /><Controls /><Page label="Home" onHotkeys={own} /></HeaderExtrasProvider>));
  dom.window.document.querySelectorAll("button")[1]!.click();
  assert.deepEqual(fired.slice(2), ["Home's shortcuts"]);
  await act(async () => root.unmount());
  dom.window.close();
});
