import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { MetadataIcon } from "#web/components/launchpad/primitives/MetadataIcon.tsx";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { PresaleMark } from "#web/components/social/post/PostMedia.tsx";
import { ArtworkMark } from "./ArtworkMark.tsx";
import { CoinMark } from "./CoinMark.tsx";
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

test("a tile's stylesheet paints the gradient the other pictures draw", () => {
  const sheet = readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8");
  assert.match(sheet, /--coin-art-gradient:.*hsl\(var\(--face\) calc\(72% .*\) 56%\), hsl\(calc\(var\(--face\) \+ 48\) calc\(64% .*\) 26%\)/);
});
