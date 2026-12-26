import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { JSDOM } from "jsdom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";

import { ShellActionsProvider, useShellAction } from "../blast-ui/shell-actions.tsx";
import { DesktopHeader } from "../blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import type { HeaderAccountState } from "../blast-ui/header-account-state.ts";
import { useHeaderSignIn } from "./SignInGate.tsx";

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "https://www.blast.fun/", pretendToBeVisual: true });
const { window } = dom;
let root: Root;
let opened = 0;

before(async () => {
  Object.assign(globalThis, {
    window, self: window, document: window.document, HTMLElement: window.HTMLElement, HTMLAnchorElement: window.HTMLAnchorElement, Element: window.Element, Node: window.Node,
    MutationObserver: window.MutationObserver, getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
  });
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
  const { createRoot } = await import("react-dom/client");
  root = createRoot(window.document.getElementById("root")!);
});
beforeEach(() => { opened = 0; });
after(async () => { await act(async () => root.unmount()); window.close(); });

function Sheet() {
  useShellAction("openSignIn", () => { opened += 1; });
  return null;
}

function Header({ state }: Readonly<{ state: HeaderAccountState }>) {
  return <DesktopHeader account={null} accountState={state} buy={null} money={null} signIn={useHeaderSignIn()} />;
}

const show = (header: ReactNode) => act(async () => root.render(<ShellActionsProvider><Sheet />{header}</ShellActionsProvider>));
const link = () => window.document.querySelector<HTMLAnchorElement>("a[data-header-sign-in]")!;

/** Presses it, and says whether the browser would still follow the link. */
async function press(init: MouseEventInit = {}) {
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  let follows = false;
  // After React's own listener; it also keeps jsdom from navigating.
  const last = (seen: Event) => { follows = !seen.defaultPrevented; seen.preventDefault(); };
  window.addEventListener("click", last, { once: true });
  await act(async () => { link().dispatchEvent(event); });
  return follows;
}

test("Sign in is a link to the sign-in page, and a press opens the sheet instead", async () => {
  await show(<Header state="guest" />);
  assert.match(link().getAttribute("href")!, /^\/sign-in\?next=/);
  assert.equal(link().textContent, "Sign in");
  assert.equal(await press(), false);
  assert.equal(opened, 1);
});

test("Ctrl or Cmd opens the page in a new tab, not the sheet", async () => {
  await show(<Header state="guest" />);
  assert.equal(await press({ ctrlKey: true }), true);
  assert.equal(await press({ metaKey: true }), true);
  assert.equal(opened, 0);
});

test("Space presses it once, as it does a button", async () => {
  await show(<Header state="guest" />);
  for (const repeat of [false, true]) {
    const key = new window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true, repeat });
    await act(async () => { link().dispatchEvent(key); });
    assert.equal(key.defaultPrevented, true, "the page does not scroll");
  }
  assert.equal(opened, 1);
});

test("while the viewer signs in it stays the same element and does nothing", async () => {
  await show(<Header state="guest" />);
  const before = link();
  await show(<Header state="guest-pending" />);
  assert.equal(link(), before);
  assert.equal(link().getAttribute("aria-disabled"), "true");
  assert.equal(await press({ ctrlKey: true }), false);
  assert.equal(opened, 0);
});
