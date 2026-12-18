import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderAsync, Resvg } from "@resvg/resvg-js";
import { escapeSvgText } from "@blast/core/modules/mission-control/card-renderer/card-brand.ts";
import { createPresaleReceiptLogo, PRESALE_RECEIPT_LOGO_SIZE, type PresaleReceiptLogo } from "@blast/core/modules/mission-control/card-renderer/presale-receipt.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { cachedCoinLogo, fetchCoinLogo } from "@blast/server/modules/presale/receipts/logo.ts";
import { artworkColors, pnlPaint as ink } from "#web/components/blast-ui/artwork-colors.ts";
import { coinArtworkIdentity } from "#web/components/blast-ui/coin-artwork-identity.ts";
import { identityHue } from "#web/components/blast-ui/identity-gradient.ts";
import { barPaint, bondLabel, STAGE, type CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { CARD_DEFS, FIELD, LOCKUP } from "#web/components/blast-ui/blocks/profile/pnl-art.ts";
import { COIN_SHARE_HEIGHT, COIN_SHARE_WIDTH } from "./share.ts";

const HOSTED_MARKS = "/blast-ui/coins/";

const logoFor = cachedCoinLogo(fetchCoinLogo, { maxBytes: 4 * 1024 * 1024 });
const fonts = resolve(process.cwd(), "../../packages/server/assets/mission-control/fonts");
const font = {
  loadSystemFonts: false,
  defaultFontFamily: "Inter",
  fontFiles: ["Bold", "ExtraBold", "Black", "BlackItalic"].map((weight) => resolve(fonts, `Inter-${weight}.ttf`)),
};

// A mark we host is a file on disk, not a URL to fetch: `fetchCoinLogo` only accepts https.
// Every curated coin whose logo lives under `public/blast-ui/coins/` takes this path, so a new
// local mark needs no change here.
export async function coinShareLogo(coin: { coinType: string | null; iconUrl: string | null }) {
  const hosted = hostedMark(coin.coinType, coin.iconUrl);
  if (!hosted) return logoFor(coin.iconUrl);
  const path = resolve("public", `.${hosted}`);
  if (hosted.endsWith(".svg")) {
    const raster = await renderAsync(await readFile(path), { fitTo: { mode: "width", value: PRESALE_RECEIPT_LOGO_SIZE } });
    return { logo: createPresaleReceiptLogo(raster.asPng()), transient: false };
  }
  const { default: sharp } = await import("sharp");
  const png = await sharp(path).resize(PRESALE_RECEIPT_LOGO_SIZE, PRESALE_RECEIPT_LOGO_SIZE).png().toBuffer();
  return { logo: createPresaleReceiptLogo(png), transient: false };
}

function hostedMark(coinType: string | null, iconUrl: string | null) {
  const curated = coinType ? coreCoin(coinType)?.logoUrl : null;
  return [curated, iconUrl].find((value) => value?.startsWith(HOSTED_MARKS) && !value.includes("..")) ?? null;
}

/**
 * What a coin link's unfurl image states. Every figure is the page's own, already written for display, or null
 * when the page has none: a missing figure leaves its label out too.
 */
export type CoinUnfurl = Readonly<{
  coinType: string | null;
  name: string;
  symbol: string;
  /** The coin the pair trades against. */
  quote: Readonly<{ symbol: string; glyph: boolean }> | null;
  cap: string | null;
  holders: number | null;
  stage: CoinShareModel["stage"] | null;
  /** Bonding progress, 0 to 100, while the coin is on its curve. */
  progress: number | null;
  /** When the figures were read, in ms. */
  asOf: number;
}>;

export type UnfurlLogos = Readonly<{ coin: PresaleReceiptLogo | null; quote: PresaleReceiptLogo | null }>;

const LEFT = 56;
const COLUMN = 640;
const COIN = { cx: 930, cy: 278, r: 166 } as const;
const BADGE = { cx: 1048, cy: 396, r: 50 } as const;
const BAR = { y: 520, height: 20 } as const;

/**
 * The link-unfurl picture, 1200 x 630: Blast's field and lockup, the ticker first, then the market cap and holders,
 * then the curve, and the coin's own mark with its quote coin on the right. Sized so a phone's preview at a third
 * of the width still reads the ticker and the two figures.
 */
export async function renderCoinShareImage(card: CoinUnfurl, logos: UnfurlLogos) {
  return (await renderAsync(coinShareSvg(card, logos), { font })).asPng();
}

/** The picture's SVG, before rasterizing. */
export function coinShareSvg(card: CoinUnfurl, logos: UnfurlLogos) {
  const symbol = clip(card.symbol, 20).replace(/^\$+/, "");
  const name = card.name && card.name !== card.symbol ? clip(card.name, 40) : "";
  const stats = [
    card.cap ? { label: "Market cap", value: card.cap, fill: ink.pink, italic: true } : null,
    card.holders === null ? null : { label: "Holders", value: card.holders.toLocaleString("en-US"), fill: ink.ink, italic: false },
  ].filter((stat) => stat !== null);
  const curve = progress(card);
  // With no figure to state, the ticker and name sit in the middle of the card instead of over an empty column.
  const figures = stats.length > 0 || curve !== "";
  const top = figures ? (name ? 198 : 214) : (name ? 318 : 346);
  return canvas(
    `<defs>${CARD_DEFS}<clipPath id="coin"><circle cx="${COIN.cx}" cy="${COIN.cy}" r="${COIN.r}"/></clipPath>` +
    `<clipPath id="quote"><circle cx="${BADGE.cx}" cy="${BADGE.cy}" r="${BADGE.r}"/></clipPath></defs>` +
    FIELD + LOCKUP +
    fitted(LEFT, top, 104, 52, COLUMN, `$${symbol}`, { fill: ink.paper, weight: 900 }) +
    (name ? fitted(LEFT, top + 56, 36, 26, COLUMN, name, { fill: ink.subtle, weight: 700 }) : "") +
    statRow(stats) +
    curve +
    (figures ? text(LEFT, 598, 24, `As of ${asOfText(card.asOf)}`, { fill: ink.subtle, weight: 700 }) : "") +
    coinMark(card, logos.coin, symbol) +
    quoteMark(card.quote, logos.quote),
  );
}

/**
 * Market cap and holders side by side, each a label over its figure; whichever is missing goes with its label. A
 * figure is never cut: when the two are too wide together, both shrink by the same factor.
 */
function statRow(stats: readonly Readonly<{ label: string; value: string; fill: string; italic: boolean }>[]) {
  const GAP = 72;
  const value = (stat: (typeof stats)[number], x: number, size: number) =>
    text(x, 400, size, stat.value, { fill: stat.fill, weight: 900, italic: stat.italic, spacing: -0.02 });
  const label = (stat: (typeof stats)[number], x: number) => text(x, 328, 28, stat.label, { fill: ink.subtle, weight: 700 });
  const labels = stats.map((stat) => width(label(stat, 0)));
  const values = stats.map((stat) => width(value(stat, 0, 76)));
  const total = values.reduce((sum, each, i) => sum + Math.max(each, labels[i]!), 0) + GAP * Math.max(0, stats.length - 1);
  const size = Math.floor(76 * Math.min(1, COLUMN / Math.max(1, total)));
  let x = LEFT;
  return stats.map((stat, i) => {
    const out = label(stat, x) + value(stat, x, size);
    x += Math.max(values[i]! * size / 76, labels[i]!) + GAP;
    return out;
  }).join("");
}

/** The curve: its percentage and a bar while bonding, a full bar and the stage's word once it has filled. */
function progress({ stage, progress: percent }: CoinUnfurl) {
  if (!stage || stage === "trading") return "";
  const done = stage === "graduated" || stage === "graduating";
  if (!done && percent === null) return "";
  const shown = done ? 100 : percent!;
  const fill = barPaint(stage, shown);
  const filled = Math.round(COLUMN * Math.min(100, Math.max(0, shown)) / 100);
  const title = done
    ? text(LEFT, BAR.y - 18, 34, STAGE[stage].label, { fill: STAGE[stage].tint, weight: 900 })
    : text(LEFT, BAR.y - 18, 28, "Bonding curve", { fill: ink.subtle, weight: 700 }) +
      text(LEFT + COLUMN, BAR.y - 18, 34, bondLabel(shown), { fill: ink.ink, weight: 900, anchor: "end" });
  return title +
    `<rect x="${LEFT}" y="${BAR.y}" width="${COLUMN}" height="${BAR.height}" rx="${BAR.height / 2}" fill="${ink.tile}"/>` +
    (filled > 0 ? `<rect x="${LEFT}" y="${BAR.y}" width="${Math.max(filled, BAR.height)}" height="${BAR.height}" rx="${BAR.height / 2}" fill="${fill}"/>` : "");
}

/** The coin's logo in a ringed disc, or its identity gradient and initial, as the in-app card draws a coin with none. */
function coinMark(card: CoinUnfurl, logo: PresaleReceiptLogo | null, symbol: string) {
  const { cx, cy, r } = COIN;
  const body = logo
    ? `<image href="data:image/png;base64,${logo.bytes}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#coin)"/>`
    : identityArt(card.coinType ?? card.symbol, symbol);
  return `<circle cx="${cx}" cy="${cy}" r="${r + 10}" fill="${ink.canvas}"/>` + body +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ink.white}" stroke-opacity=".14" stroke-width="3"/>`;
}

function identityArt(type: string, symbol: string) {
  const hue = identityHue(coinArtworkIdentity(type, type));
  const { cx, cy, r } = COIN;
  const letter = Array.from(symbol.toUpperCase())[0] ?? "?";
  return `<linearGradient id="identity" x1="0.047" x2="0.953" y1="-0.04" y2="1.04">` +
    `<stop offset="0" stop-color="hsl(${hue} 70% 66%)"/><stop offset="1" stop-color="hsl(${(hue + 52) % 360} 64% 50%)"/></linearGradient>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#identity)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${artworkColors.black}" opacity=".28"/>` +
    text(cx, cy + r * 0.38, r * 1.08, letter, { fill: artworkColors.white, weight: 900, anchor: "middle" });
}

/** The quote coin as a badge on the coin's mark, and its symbol under it. */
function quoteMark(quote: CoinUnfurl["quote"], logo: PresaleReceiptLogo | null) {
  if (!quote) return "";
  const { cx, cy, r } = BADGE;
  const inset = quote.glyph ? Math.round(r * 0.3) : 0;
  const badge = logo
    ? `<circle cx="${cx}" cy="${cy}" r="${r + 8}" fill="${ink.canvas}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${ink.tile}"/>` +
      `<image href="data:image/png;base64,${logo.bytes}" x="${cx - r + inset}" y="${cy - r + inset}" width="${(r - inset) * 2}" height="${(r - inset) * 2}"` +
      ` preserveAspectRatio="xMidYMid ${inset ? "meet" : "slice"}" clip-path="url(#quote)"/>`
    : "";
  const label = text(COIN.cx, 544, 32, "", { fill: ink.subtle, weight: 700, anchor: "middle" })
    .replace("></text>", `>Paired with <tspan fill="${ink.ink}" font-weight="900">${escapeSvgText(clip(quote.symbol, 12))}</tspan></text>`);
  return badge + label;
}

function asOfText(ms: number) {
  const date = new Date(ms);
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${day}, ${time} UTC`;
}

type TextOptions = Readonly<{ fill?: string; weight: number; italic?: boolean; anchor?: "start" | "middle" | "end"; spacing?: number }>;

function text(x: number, y: number, size: number, value: string, options: TextOptions) {
  return `<text x="${round(x)}" y="${round(y)}" font-family="Inter" font-size="${round(size)}" font-weight="${options.weight}"` +
    ` font-style="${options.italic ? "italic" : "normal"}" text-anchor="${options.anchor ?? "start"}"` +
    (options.spacing ? ` letter-spacing="${options.spacing}em"` : "") +
    ` fill="${options.fill ?? ink.ink}">${escapeSvgText(value)}</text>`;
}

/** The text at `size`, shrunk to fit `room` but never below `min`; past that its end is cut with an ellipsis. */
function fitted(x: number, y: number, size: number, min: number, room: number, value: string, options: TextOptions) {
  const at = (s: number, v: string) => text(x, y, s, v, options);
  const measured = width(at(size, value));
  if (measured <= room) return at(size, value);
  const shrunk = Math.max(min, Math.floor(size * room / measured));
  let characters = [...value];
  while (characters.length > 1 && width(at(shrunk, characters.join(""))) > room) {
    characters = [...characters.slice(0, -2), "…"];
  }
  return at(shrunk, characters.join(""));
}

function width(svgText: string) {
  const box = new Resvg(canvas(svgText), { font }).getBBox();
  return box ? box.width : 0;
}

function clip(value: string, limit: number): string {
  const characters = [...value.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim()];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : characters.join("");
}

function canvas(body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COIN_SHARE_WIDTH}" height="${COIN_SHARE_HEIGHT}" viewBox="0 0 ${COIN_SHARE_WIDTH} ${COIN_SHARE_HEIGHT}">${body}</svg>`;
}

const round = (value: number) => Math.round(value * 100) / 100;
