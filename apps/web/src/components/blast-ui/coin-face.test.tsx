import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import postcss from "postcss";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { MetadataIcon } from "#web/components/launchpad/primitives/MetadataIcon.tsx";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { PresaleMark } from "#web/components/social/post/PostMedia.tsx";
import { ArtworkMark } from "./ArtworkMark.tsx";
import { CoinMark } from "./CoinMark.tsx";
import { CoinRow } from "./CoinRow.tsx";
import { DesktopCoinCard } from "./blocks/home/desktop/DesktopCoinCard.tsx";
import { DesktopCoinRow } from "./blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopTrending } from "./blocks/home/desktop/DesktopTrending.tsx";
import { NEW_GRID } from "./blocks/home/desktop/example-coins.ts";
import { BOARD_TRENDING } from "./blocks/home/desktop/example-trending-data.ts";
import { PhoneCoinCard } from "./blocks/home/phone/PhoneCoinCard.tsx";
import { PhoneCoinRow } from "./blocks/home/phone/PhoneCoinRow.tsx";
import { BOARD_NEW } from "./blocks/home/phone/example-phone-coins.ts";
import { PostArt } from "./blocks/home/posts/PostArt.tsx";
import { CardCoin } from "./card-coin.tsx";
import { Tile, TileRing } from "./kit/Tile.tsx";

/** Two coins without a logo, each written short and in full, as different reads send them. */
const COINS = [
  { symbol: "WTF", type: "0x9a::wtf::WTF", full: `0x${"9a".padStart(64, "0")}::wtf::WTF`, saleId: `0x${"1".repeat(64)}` },
  { symbol: "nova", type: "0x7::nova::NOVA", full: `0x${"7".padStart(64, "0")}::nova::NOVA`, saleId: `0x${"2".repeat(64)}` },
] as const;

/** The hue and the letter a picture is drawn with, whichever way it is drawn. */
function pictureOf(node: ReactNode) {
  const html = renderToStaticMarkup(node);
  const hue = /data-face="(\d+)"/.exec(html) ?? /stop-color="hsl\((\d+) 72% 56%\)"/.exec(html);
  return { hue: hue && Number(hue[1]), letter: html.replace(/<[^>]*>/g, "") };
}

test("a coin without a logo has one picture on every screen: its address's colour and its letter", () => {
  const pictures = COINS.map(({ symbol, type, full, saleId }) => {
    const places: Record<string, ReactNode> = {
      "a phone row": <TileRing form="rich" progress={40} symbol={symbol} toneKey={type} />,
      "a desktop row": <TileRing form="desktop" progress={40} symbol={symbol} toneKey={full} />,
      "a list row": <Tile size="sm" symbol={symbol} toneKey={full} />,
      "a desktop thesis": <PostArt logo={null} small symbol={symbol} toneKey={type} />,
      "a post": <PresaleMark coinType={type} presaleId={saleId} src={null} symbol={symbol} />,
      "the presale window": <ArtworkMark coinType={full} fallbackId={saleId} src={null} symbol={symbol} />,
      "the coin list": <CoinMark coin={{ key: saleId, coinType: type, iconUrl: null, symbol }} />,
      "the launchpad": <MetadataIcon identity={type} src={null} symbol={symbol} />,
      "a share card": <CardCoin logo={{ png: undefined, shape: undefined, pending: false }} symbol={symbol} type={full} />,
    };
    const first = pictureOf(places["a phone row"]);
    assert.equal(first.letter, symbol[0]!.toUpperCase());
    for (const [place, node] of Object.entries(places)) assert.deepEqual(pictureOf(node), first, `${symbol}: ${place}`);
    return first;
  });
  assert.notEqual(pictures[0]!.hue, pictures[1]!.hue);
});

test("Home and the coin's page draw a sale's coin in its address's colour, not its sale's", () => {
  const [{ symbol, type, full, saleId }] = COINS;
  const quick = { quickBuy: null, onQuickBuy: () => {} };
  // Home's rows go by the sale while a coin raises; its address stands beside that key.
  const sale = { key: saleId, address: full, logo: null, symbol, tone: undefined };
  const places: Record<string, ReactNode> = {
    "a desktop row": <DesktopCoinRow coin={{ ...NEW_GRID[0]!, ...sale }} lane="new" {...quick} />,
    "a desktop card": <DesktopCoinCard coin={{ ...NEW_GRID[0]!, ...sale }} {...quick} />,
    "Trending": <DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity={false} sort={null} onSort={() => {}} onQuickBuy={() => {}}
      rows={[{ ...BOARD_TRENDING[0]!, coin: { ...BOARD_TRENDING[0]!.coin, ...sale } }]} />,
    "a phone row": <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, ...sale }} lane="new" {...quick} />,
    "a phone card": <PhoneCoinCard coin={{ ...BOARD_NEW[0]!, ...sale }} {...quick} />,
    "the coin's page": <CoinIdentityHeader coin={{ key: saleId, coinType: type, iconUrl: null }} graduated={false} name={symbol} status="" symbol={symbol} />,
  };
  const { hue } = pictureOf(<Tile symbol={symbol} toneKey={type} />);
  assert.notEqual(hue, pictureOf(<Tile symbol={symbol} toneKey={saleId} />).hue);
  for (const [place, node] of Object.entries(places)) {
    assert.equal(pictureOf(node).hue, hue, place);
    assert.match(renderToStaticMarkup(node), new RegExp(`>${symbol[0]}</`), `${place}: its letter`);
  }
});

test("a coin's logo that is not here yet leaves a quiet, empty tile; a colour and a letter mean it has none", () => {
  const [{ symbol, type, saleId }] = COINS;
  const src = "https://example.com/wtf.png";
  const read = (logo: string | null, pending = false): Record<string, ReactNode> => ({
    "a tile": <Tile pending={pending} src={logo} symbol={symbol} toneKey={type} />,
    "a ringed tile": <TileRing form="desktop" pending={pending} progress={40} src={logo} symbol={symbol} toneKey={type} />,
    "a coin mark": <CoinMark coin={{ key: saleId, coinType: type, iconPending: pending, iconUrl: logo, symbol }} />,
    "a list row": <CoinRow coin={{ type, symbol, icon: logo, iconPending: pending }} value="" />,
  });
  const loaded: Record<string, ReactNode> = {
    ...read(src),
    "the presale window": <ArtworkMark coinType={type} fallbackId={saleId} src={src} symbol={symbol} />,
    "a desktop thesis": <PostArt logo={src} small symbol={symbol} toneKey={type} />,
    "a desktop card": <DesktopCoinCard coin={{ ...NEW_GRID[0]!, key: type, address: type, logo: src, symbol }} onQuickBuy={() => {}} quickBuy={null} />,
    "a phone card": <PhoneCoinCard coin={{ ...BOARD_NEW[0]!, key: type, address: type, logo: src, symbol }} onQuickBuy={() => {}} quickBuy={null} />,
  };
  const holder = "[data-coin-mark], [data-artwork-size], .k-tile, .gc-img, .lg-img, .hp-art";
  const { document } = new JSDOM().window;
  const place = (node: ReactNode) => {
    document.body.innerHTML = renderToStaticMarkup(node);
    return document.querySelector<HTMLElement>(holder)!;
  };
  // The one rule that paints the quiet ground, over whatever the coin's own colour is.
  let quiet = "";
  postcss.parse(readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8")).walkDecls("background", ({ parent, value }) => {
    if (value === "var(--ink-tint-10)" && parent?.type === "rule" && "selector" in parent && String(parent.selector).includes("data-coin-img")) quiet = String(parent.selector);
  });
  assert.ok(quiet);
  for (const [name, node] of Object.entries(read(null, true))) {
    const tile = place(node);
    assert.equal(tile.childNodes.length, 0, `${name}: nothing stands in for a logo that is still being read`);
    assert.ok(tile.matches(quiet), `${name}: quiet while it is read`);
  }
  for (const [name, node] of Object.entries(loaded)) {
    const tile = place(node);
    const image = tile.querySelector("img")!;
    assert.ok(tile.matches(quiet) && !tile.hasAttribute("style"), `${name}: quiet while the picture loads`);
    image.dataset.ready = "";
    assert.ok(!tile.matches(quiet), `${name}: its own ground once the picture is there`);
  }
  for (const [name, node] of Object.entries(read(null))) {
    assert.ok(!place(node).matches(quiet), name);
    assert.match(renderToStaticMarkup(node), />W</, `${name}: a coin without a logo has its letter`);
  }
});

test("a tile's stylesheet paints the gradient the other pictures draw", () => {
  const sheet = readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8");
  assert.match(sheet, /--coin-art-gradient:.*hsl\(var\(--face\) calc\(72% .*\) 56%\), hsl\(calc\(var\(--face\) \+ 48\) calc\(64% .*\) 26%\)/);
});
