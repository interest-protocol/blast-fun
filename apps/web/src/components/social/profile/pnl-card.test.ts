import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { canCreatePnlCard } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { pnlCardDescription, pnlCardPng, pnlCardSvg } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";

const card = { callsign: "nova", figures: PROFILE_PNL.totals };

test("portfolio artwork uses the actual signed result and the supplied valuation line", () => {
  const svg = pnlCardSvg({ ...card, returnText: "−18.5%", values: [250, 210, 220, 180] });
  for (const text of ["PORTFOLIO", "−18.5%", "−$170.00", "@nova", "#FF6B7E", 'width="1200" height="675"', 'stroke="#FF4C98"']) assert.ok(svg.includes(text));
  assert.doesNotMatch(svg, />BUY<|>SELL</);
  assert.throws(() => pnlCardSvg({ ...card, figures: { ...card.figures, total_usd: null } }), /incomplete/);
  assert.equal(canCreatePnlCard({ ...card.figures, realized_usd: null }), false);
});

test("a known dollar result stands alone when return on cost is unavailable", () => {
  const svg = pnlCardSvg(card);
  assert.equal(svg.split(">−$170.00</text>").length, 2);
  assert.doesNotMatch(svg, />—<|>0%</);
});

test("coin artwork plots only confirmed actions and fits four-digit returns", () => {
  const trade = { invested_usd: "100.00", realized_usd: "120.00", prices: [1, 1.5, 2.2], bought: true };
  const asset = { ...PROFILE_PNL.assets[0]!, last_closed_trade: trade, open_trade: trade };
  const coin = { ...card, figures: asset, asset, returnText: "+1,280.00%" };
  const svg = pnlCardSvg({ ...coin, period: "Last closed trade" });
  assert.match(svg, />Last closed trade</);
  assert.match(svg, />BUY</);
  assert.match(svg, />SELL</);
  assert.match(svg, /fill="#3FD38B">\+1,280.00%</);
  assert.doesNotMatch(pnlCardSvg({ ...coin, period: "Open trade" }), />SELL</);
  assert.ok(pnlCardDescription(coin).includes("+$80.00"));
  const escaped = pnlCardSvg({ ...coin, callsign: "<x>&" });
  assert.ok(escaped.includes("@&lt;x&gt;&amp;"));
});

test("an open card never reconstructs a price from a rounded dollar amount", () => {
  const asset = { ...PROFILE_PNL.assets[0]!, open_trade: { invested_usd: "0.01", realized_usd: "0.00", prices: [0.004], bought: true } };
  const open = { ...card, asset, period: "Open trade" as const };
  assert.doesNotMatch(pnlCardSvg(open), />BUY</);
  assert.match(pnlCardSvg({ ...open, mark: 0.004 }), />BUY</);
});

test("coin identity survives export, including closed positions and unavailable icons", async (t) => {
  const asset = PROFILE_PNL.assets[1];
  const coinCard = { ...card, figures: asset, asset };
  const icon = "data:image/png;base64,aWNvbg==";
  const svg = pnlCardSvg(coinCard, { coinIcon: icon });
  assert.ok(svg.includes(`href="${icon}"`));
  assert.ok(svg.includes('clip-path="url(#cic)"'));
  assert.ok(!pnlCardSvg(card).includes('clip-path="url(#cic)"'), "account cards have no coin identity");
  assert.match(pnlCardSvg(coinCard), /text-anchor="middle"[^>]*>L<\/text>/, "missing icons use the coin initial");
  assert.throws(() => pnlCardSvg(coinCard, { coinIcon: 'https://outside.test/icon.png' }), /prepared card image/);

  const oldImage = Object.getOwnPropertyDescriptor(globalThis, "Image");
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const decoded: string[] = [];
  let blocked = false;
  Object.defineProperty(globalThis, "Image", { configurable: true, value: class {
    src = ""; crossOrigin = ""; naturalWidth = 64; naturalHeight = 64;
    async decode() {
      decoded.push(this.src);
      if (this.src.startsWith("https://")) {
        assert.equal(this.crossOrigin, "anonymous");
        if (blocked) throw new Error("CORS blocked");
      }
    }
  } });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => ({
    getContext: () => ({ drawImage() {} }), toDataURL: () => icon,
    toBlob: (done: BlobCallback) => done(new Blob(["png"], { type: "image/png" })),
  }) } });
  t.after(() => {
    if (oldImage) Object.defineProperty(globalThis, "Image", oldImage); else Reflect.deleteProperty(globalThis, "Image");
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument); else Reflect.deleteProperty(globalThis, "document");
  });
  const remote = { ...coinCard, asset: { ...asset, icon_url: "https://coins.test/lumn.png" } };
  assert.equal((await pnlCardPng(remote)).type, "image/png");
  const exported = () => decodeURIComponent(decoded.at(-1)!.split(",").slice(1).join(","));
  assert.ok(exported().includes(`href="${icon}" x="44"`), "remote icon is embedded in the exported artwork");
  assert.ok(!exported().includes("https://coins.test"), "the export has no dependency on a remote icon");
  blocked = true;
  assert.equal((await pnlCardPng(remote)).type, "image/png");
  assert.match(exported(), /text-anchor="middle"[^>]*>L<\/text>/, "an unavailable icon does not prevent sharing a closed loss");
});
