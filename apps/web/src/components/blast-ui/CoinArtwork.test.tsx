import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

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

test("shared artwork uses a listed coin's own image even when metadata supplies another", () => {
  const oldie = coreCoin(listedType("OLDIE"))!;
  const markup = renderToStaticMarkup(<CoinArtwork coinType={oldie.coinType} fallbackId="oldie" src="https://example.test/other-oldie.png" />);
  assert.ok(markup.includes(`href="${oldie.logoUrl}"`));
  assert.doesNotMatch(markup, /example\.test/);
});

test("only paired posters have a playback URL and even detail SSR loads only a still", async () => {
  const { loopUrl } = await import("@blast/core/modules/social/coins/coin-media-url.ts");
  const prefix = "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/" + "a".repeat(64);
  const poster = prefix + ".poster.webp";
  assert.equal(loopUrl(poster), prefix + ".motion.webp");
  assert.equal(loopUrl(poster.replace("h4swpwiztxadr5wd", "untrusted")), null);
  const draft = "cf9acd32-0659-4bf1-9a7f-df55adcb550e";
  const saved = poster.replace("/create-logos/", `/create-logos/${draft}/`);
  assert.equal(loopUrl(saved), saved.replace(".poster.", ".motion."));
  for (const invalid of ["other", draft + "/nested", "..", draft.slice(1)]) {
    assert.equal(loopUrl(saved.replace(draft, invalid)), null);
  }
  assert.equal(loopUrl(saved.replace("h4swpwiztxadr5wd", "untrusted")), null);
  for (const src of [prefix + ".webp", prefix + ".gif", poster + "?image=1", poster.replace("create-logos", "social-pictures")]) {
    assert.equal(loopUrl(src), null);
  }
  for (const detail of [true, false]) {
    const markup = renderToStaticMarkup(<CoinArtwork fallbackId="coin" src={poster} detail={detail} />);
    assert.ok(markup.includes(poster));
    assert.ok(!markup.includes(".motion.webp"));
  }
});
