import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HeaderExtrasProvider, usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { CoinOpening } from "./CoinOpening.tsx";

const MOON: OpeningCoin = {
  symbol: "MOON", name: "Moonshot", address: `0x${"0".repeat(62)}c9::moon::MOON`, logo: null,
  marketCap: "$9.4K", priceUsd: "0.0000094", holders: 1234, change: { text: "+5%", dir: "up" },
  activity: { volume: { window: "24h", text: "$900" } },
};
const text = (coin: OpeningCoin) => renderToStaticMarkup(<CoinOpening coin={coin} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the frame shows the row's own figures under the coin page's labels, and a dash for one the row does not know", () => {
  const shown = text(MOON);
  assert.match(shown, /Moonshot \$MOON \$MOON/);
  assert.match(shown, /Market cap \$9\.4K .*Liquidity — .*24h volume \$900 .*Holders 1,234 /);
  assert.doesNotMatch(shown, /\+5%/, "a launch coin's page has no move beside its cap");
});

test("a row on another window never lends its volume to the day's figure", () => {
  assert.match(text({ ...MOON, activity: { volume: { window: "1h", text: "$900" } } }), /24h volume — /);
});

test("a volume of followed trades is not the coin's own", () => {
  assert.match(text({ ...MOON, activity: { volume: { window: "24h", text: "$900", followed: true } } }), /24h volume — /);
});

test("the covered page is out of the keyboard's reach, and gets it back with its focus when the coin never opens", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  function List() {
    usePublishHeaderExtras({ buy: null, prices: "Reconnecting" });
    return <button>Moonshot</button>;
  }
  const show = (opening: boolean) => act(async () => root.render(<HeaderExtrasProvider>
    <main><div id="view"><List /></div>{opening ? <CoinOpening coin={MOON} /> : null}</main>
  </HeaderExtrasProvider>));
  await show(false);
  const view = host.querySelector<HTMLElement>("#view")!;
  const row = host.querySelector("button")!;
  row.focus();
  await show(true);
  assert.equal(view.inert, true);
  assert.ok(host.querySelector("[data-delayed]"), "figures of a list that lost its live prices say so");
  row.blur();
  await show(false);
  assert.equal(view.inert, false);
  assert.ok(document.activeElement === row, "focus is back on the pressed row");
});

test("only the picture is inert: the cover itself takes a second tap, so the row under it cannot", () => {
  assert.match(renderToStaticMarkup(<CoinOpening coin={MOON} />), /^<div class="[^"]*cover[^"]*" data-opening-coin=""><div class="[^"]*column[^"]*" inert=""/);
});
