import assert from "node:assert/strict";
import test from "node:test";

import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { holderLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinOrdersPlacement, CoinPositionPlacement, CoinPositionProvider, CoinPositionSlot, CoinPosition } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");

test("the position and order history follow the new slot even if the old rail detaches last", async t => {
  const mount = dom.document.createElement("div");
  dom.document.body.append(mount);
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const line = holderLine({ tracked_balance: "10", basis_usd: "10" }, "100", "150");
  assert.ok(line);
  const render = (phone: boolean, rail: boolean) => act(async () => root.render(<CoinPositionProvider>
    <CoinPositionPlacement><CoinPosition line={line} balance="10 MOON" label="Your position">Inline</CoinPosition></CoinPositionPlacement>
    <CoinOrdersPlacement><span data-orders="">History</span></CoinOrdersPlacement>
    <main>{phone && <CoinPositionSlot />}</main>
    <aside>{rail && <CoinPositionSlot />}</aside>
  </CoinPositionProvider>));
  await render(false, true);
  assert.ok(mount.querySelector("aside [data-orders]"));
  await render(true, true);
  await render(true, false);
  assert.equal(mount.querySelector("main [data-orders]")?.textContent, "History");
  assert.equal(mount.querySelector("main strong")?.textContent, "$15");
  await render(true, true);
  await render(false, true);
  assert.ok(mount.querySelector("aside [data-orders]"));
  assert.equal(mount.querySelectorAll("[data-orders]").length, 1);
});

for (const phone of [false, true]) {
  test(`a live position moves outside the chart and leaves no numbers after exit on ${phone ? "phone" : "desktop"}`, async t => {
    const media = dom.window.matchMedia.bind(dom.window);
    t.mock.method(dom.window, "matchMedia", (query: string) => ({ ...media(query), matches: phone && query === SHELL_PHONE_QUERY }));
    const mount = dom.document.createElement("div");
    dom.document.body.append(mount);
    const root = createRoot(mount);
    t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
    const render = (cap: string | null, cost: string | null = "10") => {
      const line = holderLine({ tracked_balance: "10", basis_usd: cost }, "100", cap);
      return act(async () => root.render(<CoinPositionProvider>
        <header><CoinPositionPlacement>{line && <CoinPosition line={line} balance="10 MOON" label="Your position">Inline</CoinPosition>}</CoinPositionPlacement></header>
        <aside><CoinPositionSlot /></aside>
      </CoinPositionProvider>));
    };
    await render("150");
    assert.equal(mount.querySelector("header")?.textContent, "");
    const card = mount.querySelector(phone ? "aside details" : "aside section");
    assert.ok(card);
    assert.match(card.querySelector(phone ? "summary" : "h2")?.textContent ?? "", /10 MOON/);
    assert.equal(card.querySelector("strong")?.textContent, "$15");
    assert.equal(card.querySelectorAll("dd")[1]?.textContent, "+$5");
    t.mock.method(card, "getBoundingClientRect", () => ({ height: 87.125 }));
    dom.window.dispatchEvent(new dom.window.Event("pagehide"));
    const saved = JSON.parse(dom.window.sessionStorage.getItem("blast.coinLayout")!);
    assert.deepEqual(saved, { at: saved.at, width: dom.window.innerWidth, position: 87.125, orders: 0 });
    if (phone) card.setAttribute("open", "");
    await render("50");
    assert.equal(card.querySelectorAll("dd")[1]?.textContent, "−$5");
    assert.equal(card.hasAttribute("open"), phone);
    await render("150", null);
    assert.match(mount.textContent ?? "", /10 MOON\$15Cost unavailable/);
    assert.equal(mount.querySelector("dd, summary"), null);
    assert.doesNotMatch(mount.textContent ?? "", /%|Profit|P&L/);
    await render(null);
    assert.equal(mount.textContent, "");
    dom.window.dispatchEvent(new dom.window.Event("pagehide"));
    assert.equal(dom.window.sessionStorage.getItem("blast.coinLayout"), null);
  });
}

test("a sold position stays, untouchable and unchanged, only until its exit ends; another wallet's goes at once", async t => {
  const styleOf = dom.window.getComputedStyle.bind(dom.window);
  // The test DOM runs no transitions: name one on every element, and end it by hand.
  const moving = (element: Element) => new Proxy(styleOf(element), { get: (style, key) => key === "transitionDuration" ? "0.28s" : Reflect.get(style, key) });
  t.mock.method(dom.window, "getComputedStyle", moving);
  t.mock.method(globalThis, "getComputedStyle", moving);
  const exit = Promise.withResolvers<void>();
  const prototype = dom.window.HTMLElement.prototype as unknown as { getAnimations?: () => unknown[] };
  const before = prototype.getAnimations;
  let asked = 0;
  prototype.getAnimations = () => (asked += 1, [{ finished: exit.promise, pending: false, playState: "running" }]);
  t.after(() => { prototype.getAnimations = before; });
  t.mock.getter(dom.window.HTMLElement.prototype, "scrollHeight", () => 90);
  const mount = dom.document.createElement("div");
  dom.document.body.append(mount);
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const line = holderLine({ tracked_balance: "10", basis_usd: "10" }, "100", "150");
  const render = (held: boolean, wallet = "a") => act(async () => root.render(<CoinPositionProvider>
    <CoinPositionPlacement key={wallet} none={!held}>{held ? <CoinPosition line={line} balance="10 MOON" label="Your position">Inline</CoinPosition> : null}</CoinPositionPlacement>
    <CoinPositionSlot />
  </CoinPositionProvider>));
  const card = () => mount.querySelector("[data-coin-position]");
  // A slow machine can draw the first frame, which ends the starting style, before the render returns: watch it go.
  const started = new Set<Node>();
  const watcher = new dom.window.MutationObserver(records => { for (const { target } of records) started.add(target); });
  watcher.observe(mount, { subtree: true, attributes: true, attributeFilter: ["data-starting-style"] });
  t.after(() => watcher.disconnect());
  await render(true);
  const shown = card();
  assert.ok(shown && !shown.closest("[inert], [data-starting-style]"), "a card that comes with the page is just there");
  await render(false);
  await waitFor(() => shown.closest("[data-ending-style]") !== null, "the exit begins");
  assert.ok(card() === shown && shown.closest("[inert][aria-hidden]"), "the same card leaves");
  assert.equal(card()?.querySelector("strong")?.textContent, "$15");
  await render(false, "b");
  assert.equal(card(), null, "another wallet never sees it leave");
  assert.equal(started.size, 0, "nothing has opened yet");
  await render(true, "b");
  const place = card()?.parentElement;
  assert.ok(place && !place.closest("[inert]"), "the bought card is there");
  await waitFor(() => started.has(place), "a buy opens the place");
  await render(false, "b");
  await waitFor(() => card()?.closest("[data-ending-style]") != null, "the second exit begins");
  await render(true, "b");
  await waitFor(() => card() !== null && !card()?.closest("[inert], [data-ending-style]"), "a buy during the exit brings the card back");
  await render(false, "b");
  await waitFor(() => card()?.closest("[data-ending-style]") != null, "the third exit begins");
  asked = 0;
  await waitFor(() => asked > 0, "the exit is being watched");
  assert.ok(card(), "it waits for the exit");
  exit.resolve();
  await waitFor(() => card() === null, "the exit ends");
});
