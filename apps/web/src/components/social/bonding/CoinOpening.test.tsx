import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HeaderExtrasProvider, usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { Publish } from "#web/components/blast-ui/service-notices.ts";
import { PRICE_DELAY_NOTICE } from "#web/components/launchpad/coin/price-delay.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { CoinOpening } from "./CoinOpening.tsx";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { coinFrame, warmCoinPage } from "./coin-frame-code.ts";
import { OpenedCoinLoading, PressedCoin } from "./coin-opening.tsx";

const MOON: OpeningCoin = {
  symbol: "MOON", name: "Moonshot", address: `0x${"0".repeat(62)}c9::moon::MOON`, logo: null,
  marketCap: "$9.4K", priceUsd: "0.0000094", holders: 1234, change: { text: "+5%", dir: "up" },
  activity: { volume: { window: "24h", text: "$900" } },
};
const text = (coin: OpeningCoin) => renderToStaticMarkup(<CoinOpening coin={coin} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the frame shows the row's own figures under the coin page's labels, and a skeleton for one the row does not know", () => {
  const shown = text(MOON);
  assert.match(shown, /Moonshot \$MOON \$MOON/);
  assert.match(shown, /Market cap \$9\.4K Price \$0\.0₅94 \+5% 24h 24h volume \$900 Liquidity 00\.0K Holders 1,234 ATH 00\.0K Supply 00\.0K /);
});

/** Jose, 2026-12-30: an old listed coin has no holder count, and never will, so the frame keeps no place for one. */
test("the frame of a coin whose holders nobody counts has no place for them", () => {
  const uncounted = { ...MOON, holders: null, address: listedType("HARBOR") };
  assert.match(text(uncounted), /Liquidity 00\.0K High 00\.0K/);
  assert.match(text({ ...uncounted, address: listedType("BELL") }), /Holders 00\.0K/, "one still being counted waits for it");
});

test("a row on another window never lends its volume or its move to the day's figures", () => {
  const shown = text({ ...MOON, activity: { volume: { window: "1h", text: "$900" } } });
  assert.match(shown, /24h volume 00\.0K /);
  assert.doesNotMatch(shown, /\+5%/);
});

test("a volume of followed trades is not the coin's own", () => {
  assert.match(text({ ...MOON, activity: { volume: { window: "24h", text: "$900", followed: true } } }), /24h volume 00\.0K /);
});

test("the covered lists are out of the keyboard's reach, and get it back with its focus when the coin never opens", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  const show = (opening: boolean) => act(async () => root.render(
    <div><main><div id="view"><nav>Launch</nav><div data-home-lists=""><button>Moonshot</button></div></div>{opening ? <CoinOpening coin={MOON} /> : null}</main>
      <aside>Buy allocation</aside><div data-shell-strip="" /><div><div data-shell-strip=""><a href="#sui">SUI</a></div></div></div>));
  await show(false);
  const view = host.querySelector<HTMLElement>("[data-home-lists]")!;
  const row = host.querySelector("button")!;
  row.focus();
  await show(true);
  assert.equal(view.inert, true);
  assert.equal(host.querySelector("aside")!.inert, true, "the side column is under the frame too");
  assert.deepEqual([...host.querySelectorAll<HTMLElement>("[data-shell-strip]")].map((strip) => strip.inert), [true, true], "so is a phone's 24h strip");
  assert.equal(host.querySelector<HTMLElement>("nav")!.closest("[inert]"), null, "what stays in view stays in use");
  row.blur();
  await show(false);
  assert.equal(view.inert, false);
  assert.equal(host.querySelector("aside")!.inert, false);
  assert.ok(document.activeElement === row, "focus is back on the pressed row");
});

test("figures that were late at the press stay marked, though their list recovers before the frame's code is here", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  function List({ late }: { late: boolean }) {
    usePublishHeaderExtras({ buy: null, prices: late ? "Reconnecting" : "Live" });
    return null;
  }
  const show = (late: boolean, pressed: boolean) => act(async () => root.render(<HeaderExtrasProvider>
    <List late={late} />{pressed ? <PressedCoin coin={MOON} /> : null}
  </HeaderExtrasProvider>));
  await show(true, false);
  await show(true, true);
  await show(false, true);
  assert.equal(host.childElementCount, 0, "no frame before its code");
  await act(async () => warmCoinPage());
  await waitFor(() => host.querySelector("[data-opening-coin]"), "the frame");
  assert.match(host.textContent, /Prices delayed/);
  await act(async () => root.render(<OpenedCoinLoading coin={MOON} />));
  assert.match(host.querySelector('[data-coin-page=""]')!.textContent, /Prices delayed/, "and on the page's own loading screen");
});

test("the frame waits for the next paint, and a coin given up by then draws none", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  await act(async () => warmCoinPage());
  await waitFor(() => coinFrame(), "the frame's code");
  const paints = new Map<number, FrameRequestCallback>();
  t.mock.method(globalThis, "requestAnimationFrame", (paint: FrameRequestCallback) => { paints.set(paints.size + 1, paint); return paints.size; });
  t.mock.method(globalThis, "cancelAnimationFrame", (id: number) => { paints.delete(id); });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  const press = (coin: OpeningCoin | null) => act(async () => root.render(<HeaderExtrasProvider>{coin && <PressedCoin coin={coin} />}</HeaderExtrasProvider>));
  await press(MOON);
  assert.equal(host.childElementCount, 0);
  await press(null);
  assert.equal(paints.size, 0);
  await press(MOON);
  await act(async () => { for (const paint of paints.values()) paint(0); });
  assert.ok(host.querySelector("[data-opening-coin]"));
});

test("a frame with old figures turns the status icon yellow until it goes", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const notices = new Map<string, string | null>();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const show = (coin: OpeningCoin) => act(async () => root.render(<Publish.Provider value={(id, message) => { notices.set(id, message); }}><CoinOpening coin={coin} /></Publish.Provider>));
  await show(MOON);
  assert.deepEqual([...notices.values()], []);
  await show({ ...MOON, stats: { top10: { text: "12%", old: true } } as OpeningCoin["stats"] });
  assert.deepEqual([...notices.values()], [PRICE_DELAY_NOTICE]);
  await act(async () => root.unmount());
  assert.deepEqual([...notices.values()], [null]);
});

test("a row that calls its figures old opens a frame that does too", () => {
  assert.match(renderToStaticMarkup(<CoinOpening coin={{ ...MOON, stats: { top10: { text: "12%", old: true } } as OpeningCoin["stats"] }} />), /Prices delayed/);
  assert.doesNotMatch(renderToStaticMarkup(<CoinOpening coin={MOON} />), /Prices delayed/);
});

test("only the picture is inert: the cover itself takes a second tap, so the row under it cannot", () => {
  assert.match(renderToStaticMarkup(<CoinOpening coin={MOON} />), /^<div class="[^"]*cover[^"]*" data-opening-coin=""><div class="[^"]*column[^"]*" inert=""/);
});
