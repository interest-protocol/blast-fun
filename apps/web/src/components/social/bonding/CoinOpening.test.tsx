import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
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

test("only the picture is inert: the cover itself takes a second tap, so the row under it cannot", () => {
  assert.match(renderToStaticMarkup(<CoinOpening coin={MOON} />), /^<div class="[^"]*cover[^"]*" data-opening-coin=""><div class="[^"]*column[^"]*" inert=""/);
});
