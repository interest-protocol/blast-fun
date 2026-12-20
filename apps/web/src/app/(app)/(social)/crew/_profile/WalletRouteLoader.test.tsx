import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { RoutedTrades } from "@blast/core/web/contracts/routed-trades.ts";
import { WalletRouteLoader } from "./WalletRouteLoader.tsx";

test("a successful single-page retry clears the previous batch failure with more history available", async t => {
  const dom = new JSDOM("<main></main>", { pretendToBeVisual: true, url: "https://blast.test" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const mount = document.querySelector("main")!;
  const root = createRoot(mount);
  t.after(() => {
    act(() => root.unmount());
    dom.window.close();
  });
  const page: RoutedTrades = { address: "0x" + "1".repeat(64), next: "a", skipped: 25, trades: [], scope: "single_router_receipts" };
  const pages = [page];
  let reads = 0;
  const next = async () => ++reads === 1 ? undefined : [...pages, { ...page, next: "b" }];
  const render = async (failed: boolean) => act(async () => root.render(
    <WalletRouteLoader pages={pages} end={Date.now()} busy={false} failed={failed} next={next} cancel={() => {}} />,
  ));
  await render(false);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => mount.querySelector("button")!.click());
  await act(async () => t.mock.timers.tick(1500));
  await render(true);
  assert.match(mount.textContent, /Couldn’t load older swaps/);
  const retry = Array.from(mount.querySelectorAll("button")).find(el => el.textContent === "Retry older swaps");
  assert.ok(retry);
  await act(async () => retry.click());
  await render(false);
  assert.equal(reads, 2);
  assert.doesNotMatch(mount.textContent, /Couldn’t|Retry/);
  assert.match(mount.textContent, /Older swaps/);
});

test("returning to the foreground continues the same batch, but manual pause stays paused", async t => {
  const dom = new JSDOM("<main></main>", { pretendToBeVisual: true, url: "https://blast.test" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const mount = document.querySelector("main")!;
  const root = createRoot(mount);
  t.after(() => {
    act(() => root.unmount());
    dom.window.close();
  });
  const page = { address: "0x" + "1".repeat(64), next: "a", skipped: 50, trades: [], through: 42, scope: "single_router_history" as const };
  let reads = 0;
  const next = async () => { reads++; return [page, { ...page, next: null }]; };
  await act(async () => root.render(<WalletRouteLoader pages={[page]} end={Date.now()} busy={false} failed={false} next={next} cancel={() => {}} />));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const change = async (hidden: boolean) => act(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new dom.window.Event("visibilitychange"));
  });
  const click = async () => act(async () => mount.querySelector("button")!.click());
  await click();
  await change(true);
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(reads, 0);
  await change(false);
  assert.equal(reads, 1);
  await click();
  await change(true);
  await act(async () => t.mock.timers.tick(1000));
  await click();
  await change(false);
  assert.equal(reads, 1);
  assert.match(mount.textContent, /Paused/);
});
