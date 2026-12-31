import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { coinShareLogo, coinShareSvg, renderCoinShareImage, type CoinUnfurl } from "./share-image.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { rateFromPrices } from "./share-rate.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fontCoverage } from "./font-coverage.ts";

const asOf = Date.UTC(2026, 11, 18, 7, 55);
const bonding: CoinUnfurl = {
  coinType: "0x6e1f9a6b2c1d4e5f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f::nova::NOVA",
  name: "Nova Rocket", symbol: "NOVA", quote: { symbol: "SUI", glyph: true },
  cap: "$48.2K", holders: 1284, stage: "bonding", progress: 63.4, asOf,
};
const graduated: CoinUnfurl = { ...bonding, stage: "graduated", progress: null, cap: "$1.82M", holders: 12408 };
const none = { coin: null, quote: null };

async function pixel(png: Buffer, left: number, top: number) {
  return [...await sharp(png).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
}

test("a bonding coin states its ticker, quote, market cap, holders and curve, and when they were read", () => {
  const svg = coinShareSvg(bonding, none);
  for (const text of ["$NOVA", "Nova Rocket", "Market cap", "$48.2K", "Holders", "1,284", "Bonding curve", "63.4%", "As of Dec 18, 07:55 UTC", "Paired with", ">SUI</text>"]) {
    assert.ok(svg.includes(text), text);
  }
  assert.ok(!svg.includes("Graduated"));
});

test("a graduated coin says Graduated in place of a percentage", () => {
  const svg = coinShareSvg(graduated, none);
  assert.ok(svg.includes(">Graduated</text>"));
  assert.ok(!svg.includes("Bonding curve") && !svg.includes("%</text>"));
});

test("a missing figure is left out with its label, never drawn as a zero or a dash", () => {
  const svg = coinShareSvg({ ...bonding, cap: null, holders: null }, none);
  for (const text of ["Market cap", "Holders", "—", ">0<"]) assert.ok(!svg.includes(text), text);
  assert.ok(svg.includes("Bonding curve"));
  const bare = coinShareSvg({ ...bonding, cap: null, holders: null, stage: null, progress: null, quote: null }, none);
  for (const text of ["Bonding curve", "As of", "Paired with"]) assert.ok(!bare.includes(text), text);
});

test("a long ticker shrinks to fit or ends with an ellipsis, and a figure is never cut", () => {
  const svg = coinShareSvg({ ...bonding, symbol: "SUPERLONGTICKERWITHMORE", name: "N".repeat(60), cap: "1.24M\u00a0ONE", holders: 1234567 }, none);
  assert.ok(svg.includes("1,234,567") && svg.includes("1.24M\u00a0ONE"));
  assert.ok(/>\$SUPERLONG[A-Z]*…</.test(svg), "the ticker ends with an ellipsis");
});

test("the picture is 1200 x 630, paints the curve by stage and draws a coin with no icon from its identity", async () => {
  const sui = (await coinShareLogo({ coinType: "0x2::sui::SUI", iconUrl: null })).logo;
  assert.ok(sui);
  const live = Buffer.from(await renderCoinShareImage(bonding, { coin: null, quote: sui }));
  assert.equal(live.readUInt32BE(16), 1200);
  assert.equal(live.readUInt32BE(20), 630);
  const [r, g, b] = await pixel(live, 70, 530);
  assert.ok(r! > 200 && g! < 140 && b! > 120, `a bonding bar is pink: ${[r, g, b]}`);
  const [gr, gg] = await pixel(Buffer.from(await renderCoinShareImage(graduated, none)), 70, 530);
  assert.ok(gg! > 180 && gr! < 120, `a graduated bar is green: ${[gr, gg]}`);
  // No icon: the identity gradient fills the disc instead of the empty canvas.
  const disc = await pixel(live, 860, 200);
  assert.ok(Math.max(...disc) > 60, `the coin disc is painted: ${disc}`);
  // The quote line shows the SUI mark between "Paired with" and the symbol, not the word alone.
  const icon = /<clipPath id="quote"><circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/.exec(coinShareSvg(bonding, { coin: null, quote: sui }));
  assert.ok(icon, "the quote icon is placed");
  const [cx, cy, radius] = icon.slice(1).map(Number) as [number, number, number];
  const box = await sharp(live).extract({ left: Math.round(cx - radius), top: Math.round(cy - radius), width: Math.round(2 * radius), height: Math.round(2 * radius) }).removeAlpha().raw().toBuffer();
  const blue = box.some((_, i) => i % 3 === 0 && box[i + 2]! > 200 && box[i]! < 120);
  assert.ok(blue, "the SUI mark is drawn in the quote line");
  assert.ok(cx + radius < 1144 && cx - radius > 700, `the icon sits in the line under the coin: ${cx}`);
});

test("the quote rate is the fresh first-party price; no entry is no rate, a stale or malformed answer is unknown", () => {
  const type = "0x2::sui::SUI";
  const now = 1_000_000_000;
  const body = (entry: Record<string, unknown> | null) => ({
    window: "1h", clock_ms: now, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 },
    prices: entry ? [{ presale_id: null, coin_type: type, tier: "5m", from_ms: now - 3_600_000, points: [], price_usd: "3.5", price_24h_usd: null,
      change_24h_bps: null, day_open_usd: null, day_open_ms: null, price_as_of_ms: now - 1_000, ...entry }] : [],
  });
  const fresh = rateFromPrices(body({}), type, now);
  if (!fresh.known) assert.fail("a schema change in prices.ts broke this fixture: update it");
  assert.deepEqual(fresh, { rate: "3.5", known: true, until: now - 1_000 + PORTFOLIO_PRICE_MAX_AGE_MS }, "fresh by the price's own time");
  assert.deepEqual(rateFromPrices(body(null), type, now), { rate: null, known: true });
  assert.deepEqual(rateFromPrices(body({ price_usd: null }), type, now), { rate: null, known: true });
  assert.deepEqual(rateFromPrices(body({ price_as_of_ms: now - 600_000 }), type, now), { rate: null, known: false });
  assert.deepEqual(rateFromPrices({ nope: true }, type, now), { rate: null, known: false });
});

test("text Inter cannot draw is dropped, not drawn as boxes; an emptied ticker falls back to the coin type's name", () => {
  const covered = fontCoverage(readFileSync(resolve(process.cwd(), "../../packages/server/assets/mission-control/fonts/Inter-Black.ttf")));
  assert.ok(covered("A".codePointAt(0)!) && covered("Ж".codePointAt(0)!) && covered("$".codePointAt(0)!));
  assert.ok(!covered("狗".codePointAt(0)!) && !covered("🚀".codePointAt(0)!));
  const svg = coinShareSvg({ ...bonding, symbol: "狗狗币", name: "🚀 Moon 🚀" }, none);
  assert.ok(svg.includes(">$NOVA</text>"), "the ticker falls back to the type's struct name");
  assert.ok(svg.includes(">Moon</text>"));
  assert.ok(!/[狗🚀]/u.test(svg));
  const bare = coinShareSvg({ ...bonding, symbol: "🚀", name: "🚀", coinType: null }, none);
  assert.ok(bare.includes(">$COIN</text>") && !bare.includes(">🚀<"));
});

test("two wide figures shrink together and stay inside the left column", () => {
  const svg = coinShareSvg({ ...bonding, cap: "999.99M\u00a0LONGQUOTE", holders: 123_456_789 }, none);
  const figures = [...svg.matchAll(/<text x="([\d.]+)" y="400" font-family="Inter" font-size="([\d.]+)"[^>]*>([^<]*)</g)];
  assert.equal(figures.length, 2);
  assert.equal(figures[0]![2], figures[1]![2], "one size for both figures");
  assert.ok(Number(figures[1]![1]) < 600, "the second figure starts inside the column");
});
