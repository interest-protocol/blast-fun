import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { CoinArtwork } from "./CoinArtwork";
import { PAY_COIN_ICON } from "./coin-brand";

test("coin artwork uses the shared native marks and gives Sui a transparent slot", () => {
  const metadata = "https://example.com/coin.png";
  const sui = renderToStaticMarkup(<CoinArtwork coinType={SUI_COIN_TYPE} fallbackId="sui" src={metadata} />);
  const usdc = renderToStaticMarkup(<CoinArtwork coinType={USDC_COIN_TYPE} fallbackId="usdc" src={metadata} />);
  assert.ok(sui.includes(`href="${PAY_COIN_ICON.SUI}"`));
  assert.match(sui, /data-coin-brand="glyph"/);
  assert.doesNotMatch(sui, /<rect|example\.com/);
  assert.ok(usdc.includes(`href="${PAY_COIN_ICON.USDC}"`));
  assert.match(usdc, /data-coin-brand="disc"/);
  assert.doesNotMatch(usdc, /<rect|example\.com/);

  const otherSui = renderToStaticMarkup(<CoinArtwork coinType="0x1::sui::SUI" fallbackId="sui" src={metadata} />);
  assert.ok(otherSui.includes(`src="${metadata}"`));
});
