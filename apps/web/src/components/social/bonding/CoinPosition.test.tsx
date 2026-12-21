import assert from "node:assert/strict";
import test from "node:test";

import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { holderLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinOrdersPlacement, CoinPositionProvider, CoinPositionSlot, CoinPosition } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");

test("the position and order history follow the new slot even if the old rail detaches last", async t => {
  const mount = dom.document.createElement("div");
  dom.document.body.append(mount);
  const root = createRoot(mount);
  t.after(async () => { await act(async () => root.unmount()); mount.remove(); });
  const line = holderLine({ tracked_balance: "10", basis_usd: "10" }, "100", "150");
  assert.ok(line);
  const render = (phone: boolean, rail: boolean) => act(async () => root.render(<CoinPositionProvider>
    <CoinPosition line={line} balance="10 MOON" label="Your position">Inline</CoinPosition>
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
        <header>{line && <CoinPosition line={line} balance="10 MOON" label="Your position">Inline</CoinPosition>}</header>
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
