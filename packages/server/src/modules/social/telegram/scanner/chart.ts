import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { renderAsync } from "@resvg/resvg-js";
import sharp from "sharp";
import {
  brandLockup,
  svgText,
  CARD_PALETTE as ink,
} from "@blast/core/modules/mission-control/card-renderer/card-brand.ts";
import type { PresaleReceiptLogo } from "@blast/core/modules/mission-control/card-renderer/presale-receipt.ts";
import type { PricePoint } from "@blast/core/modules/social/contracts/prices.ts";
import { cardAssetPath } from "@blast/server/lib/card-assets.ts";
import { displayPrice, symbolOf, metrics } from "./card.ts";
import type { ScannerMarket } from "./market.ts";

const width = 704,
  height = 444,
  footer = 92,
  header = 124,
  frames = 24;
const font = {
  loadSystemFonts: false,
  defaultFontFamily: "Inter",
  fontFiles: ["Bold", "Black"].map((w) =>
    cardAssetPath("fonts/Inter-" + w + ".ttf"),
  ),
};
const svg = (h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}"><rect width="100%" height="100%" fill="#101117"/>${body}</svg>`;

function heading(
  coin: ScannerMarket,
  logo: PresaleReceiptLogo | null,
  price: string,
  move: string,
  color: string,
  range: string,
) {
  const ticker = symbolOf(coin);
  const usd = displayPrice(price);
  const icon = logo
    ? `<defs><clipPath id="crop"><circle cx="72" cy="68" r="44"/></clipPath></defs><image href="data:image/png;base64,${logo.bytes}" x="28" y="24" width="88" height="88" clip-path="url(#crop)"/>`
    : `<circle cx="72" cy="68" r="44" fill="#351e30"/>` +
      svgText(72, 81, 38, ink.punch, Array.from(ticker)[0]!, {
        weight: 900,
        anchor: "middle",
      });
  return svg(
    header,
    icon +
      svgText(
        134,
        64,
        Math.min(45, Math.floor(356 / (ticker.length + 1))),
        ink.paper,
        "$" + ticker,
        { weight: 900, spacing: -0.025 },
      ) +
      svgText(
        135,
        103,
        Math.min(27, Math.floor(295 / usd.length)),
        ink.paper,
        usd,
        { weight: 700 },
      ) +
      svgText(674, 103, 21, ink.muted, range, { weight: 700, anchor: "end" }) +
      svgText(478, 103, 26, color, move, { weight: 700, anchor: "end" }) +
      brandLockup(533, 23, 142),
  );
}

async function statsBar(coin: ScannerMarket) {
  const { cap, volume, volumeLabel, holders } = metrics(coin);
  const cell = (x: number, title: string, value: string | null) =>
    svgText(
      x,
      30,
      title.length > 12 ? 17 : 19,
      ink.muted,
      title.toUpperCase(),
      {
        anchor: "middle",
        weight: 700,
        spacing: 0.05,
      },
    ) +
    svgText(x, 69, 32, ink.paper, value ?? "—", {
      anchor: "middle",
      weight: 900,
    });
  const body =
    '<path d="M28 0H676 M235 16V74 M469 16V74" stroke="#30323b" stroke-width="2"/>' +
    cell(118, "Market cap", cap) +
    cell(352, volumeLabel, volume) +
    cell(586, "Holders", holders);
  return (await renderAsync(svg(footer, body), { font })).pixels;
}

// The first frame doubles as the still preview. Reveal only the observed path,
// preserving the actual elapsed time between prices, then hold the final quote.
export async function renderChart(
  coin: ScannerMarket,
  points: readonly PricePoint[],
  logo: PresaleReceiptLogo | null,
) {
  const first = points[0],
    last = points.at(-1);
  if (
    !first ||
    !last ||
    points.length < 2 ||
    points.length > 128 ||
    last[0] <= first[0]
  )
    return;
  const values = points.map((p) => Number(p[1]));
  if (
    values.some(
      (v, i) =>
        !Number.isFinite(v) ||
        v <= 0 ||
        (i > 0 && points[i]![0] <= points[i - 1]![0]),
    )
  )
    return;
  const min = Math.min(...values),
    max = Math.max(...values);
  const span = last[0] - first[0];
  const bps = changeBps(last[1], first[1]);
  if (bps === null || !Number.isFinite(bps)) return;
  const change = bps / 100;
  const color = change === 0 ? "#97baff" : change > 0 ? "#42efb1" : "#ff627e";
  const move =
    new Intl.NumberFormat("en-US", {
      signDisplay: "exceptZero",
      maximumFractionDigits: 2,
      notation: "compact",
    }).format(change) + "%";
  const range =
    span >= 86400000
      ? "24H"
      : span >= 3600000
        ? (span / 3600000).toFixed(1) + "H"
        : span < 60000
          ? "<1M"
          : Math.round(span / 60000) + "M";
  const banner = (
    await renderAsync(
      heading(coin, logo, last[1], move, color, range + "  /  USD"),
      { font },
    )
  ).pixels;
  const line = points.map(([t], i) => ({
    x: 30 + 644 * ((t - first[0]) / span),
    y: max === min ? 110 : 192 - (159 * (values[i]! - min)) / (max - min),
  }));
  const path =
    "M" + line.map(({ x, y }) => x.toFixed(2) + " " + y.toFixed(2)).join(" L");
  const background = `<defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".32"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
 <path d="M30 33H674 M30 86H674 M30 139H674 M30 192H674 M191 18V206 M352 18V206 M513 18V206" stroke="#262832" stroke-width="1.5" stroke-dasharray="4 7"/>
 <path d="${path}" stroke="${color}" stroke-width="4" fill="none" opacity=".19"/>`;
  const stats = await statsBar(coin);
  const stride = width * height * 4;
  const pixels = Buffer.alloc(stride * frames);
  for (let i = 0; i < frames; i++) {
    const x = i === 0 ? 674 : 30 + (644 * i) / frames;
    const end = line.findIndex((p, j) => j > 0 && p.x >= x);
    const a = line[end - 1]!,
      b = line[end]!;
    const y = a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    const body =
      background +
      `<clipPath id="cut"><rect width="${x}" height="228"/></clipPath>
 <g clip-path="url(#cut)"><path d="${path} L674 227 H30Z" fill="url(#wash)"/>
 <path d="${path}" stroke="${color}" stroke-width="12" opacity=".11" fill="none" stroke-linejoin="round"/>
 <path d="${path}" stroke="${color}" stroke-width="5" fill="none" stroke-linejoin="round"/></g>
 <circle cx="${x}" cy="${y}" r="16" fill="${color}" opacity=".21"/>
 <circle cx="${x}" cy="${y}" r="8" fill="${color}" stroke="#101117" stroke-width="3"/>`;
    banner.copy(pixels, i * stride);
    stats.copy(pixels, (i + 1) * stride - width * footer * 4);
    (
      await renderAsync(svg(height - header - footer, body), {
        font: { loadSystemFonts: false },
      })
    ).pixels.copy(pixels, i * stride + width * header * 4);
  }
  return sharp(pixels, {
    raw: { width, height: height * frames, channels: 4, pageHeight: height },
  })
    .gif({
      loop: 0,
      delay: [2600, ...Array<number>(frames - 1).fill(60)],
      effort: 2,
      dither: 0,
      colours: 128,
    })
    .toBuffer();
}
