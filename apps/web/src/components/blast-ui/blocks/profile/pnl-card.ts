import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import type { PnlAsset, PnlFigures } from "@blast/core/web/contracts/pnl.ts";
import { canCreatePnlCard, pnlFigure } from "./pnl-model.ts";

import { escapeSvgText } from "@blast/core/web/card-brand.ts";
import { CARD_DEFS, COIN_FADE, FIELD, LOCKUP, PORTFOLIO_FADE } from "./pnl-art.ts";
import { chart, executionSeries } from "./pnl-chart.ts";

export type PnlCard = Readonly<{
  callsign: string;
  figures: PnlFigures;
  wallet?: boolean;
  days?: 7 | 30;
  values?: readonly number[];
  period?: "Open trade" | "Last closed trade" | "Since launch";
  returnText?: string | null;
  asset?: PnlAsset;
  mark?: number;
}>;

export function pnlCardDescription({ callsign, figures, asset, wallet, period, days, returnText }: PnlCard): string {
  if (asset && period) return `@${callsign} · $${asset.symbol} · ${period} · ${pnlFigure(figures.total_usd).text}${returnText ? " · " + returnText : ""}`;
  return `@${callsign} · ${asset ? `$${asset.symbol}` : wallet ? "Wallet" : "Account"} PnL ${days ? days + " days" : "since launch"} ${pnlFigure(figures.total_usd).text}.${asset?.tracked_balance === "0" ? " Closed position." : ""}`;
}

// Inter 900 italic advances from Blast_social_cards_v2/source/pnl_card.js.
const widths: Record<string, number> = {
  "0": .642, "1": .373, "2": .59, "3": .598, "4": .65, "5": .581, "6": .605, "7": .539,
  "8": .602, "9": .606, "+": .638, "−": .638, "-": .638, "%": .978, ".": .226, ",": .226, "$": .645,
};

function width(text: string) {
  return [...text].reduce((sum, c) => sum + (widths[c] ?? .6), 0);
}

function identity({ asset, days, period }: PnlCard, icon?: string) {
  if (!asset) return `<text x="44" y="189" font-size="36" font-weight="800" letter-spacing=".02em">PORTFOLIO${days ? " · " + days + "D" : ""}</text>`;
  if (icon && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(icon)) throw new Error("Use a prepared card image.");
  const image = icon
    ? `<image href="${icon}" x="44" y="150" width="52" height="52" preserveAspectRatio="xMidYMid slice" clip-path="url(#cic)"/>`
    : `<text x="70" y="185" font-size="26" font-weight="800" text-anchor="middle">${escapeSvgText([...asset.symbol][0]?.toUpperCase() ?? "?")}</text>`;
  const name = "$" + asset.symbol.replace(/^\$/, "");
  const size = Math.min(36, Math.floor((period ? 360 : 560) / Math.max(1, [...name].length)));
  return `<rect x="44" y="150" width="52" height="52" rx="13" fill="${pnlPaint.tile}"/>${image}
    <text x="114" y="189" font-size="${size}" font-weight="800" letter-spacing="-.01em">${escapeSvgText(name)}${period ? `<tspan dx="16" font-size="22" font-weight="700" fill="${pnlPaint.subtle}">${escapeSvgText(period)}</tspan>` : ""}</text>`;
}

export function pnlCardSvg(card: PnlCard, options: { coinIcon?: string; fonts?: readonly string[] } = {}): string {
  if (!canCreatePnlCard(card.figures)) throw new Error("PnL is incomplete. Wait for prices and history to update.");
  const total = pnlFigure(card.figures.total_usd);
  const color = total.tone === "up" ? pnlPaint.gain : total.tone === "down" ? pnlPaint.loss : pnlPaint.ink;
  const headline = card.returnText ?? total.text;
  const size = Math.min(204, Math.floor((total.tone === "up" ? 840 : 490) / width(headline)));
  const dollars = Math.min(52, Math.floor(456 / (width(total.text) + .04 * total.text.length)));
  const line = card.asset ? executionSeries(card.asset, card.period, card.mark) : { portfolio: true, values: card.values ?? [] };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" fill="${pnlPaint.ink}">
    <defs>${fontCss(options.fonts)}${CARD_DEFS}${card.asset ? COIN_FADE : PORTFOLIO_FADE}</defs>
    ${FIELD}${chart(line, color, 44 + size * width(headline))}${LOCKUP}
    ${identity(card, options.coinIcon)}
    <text x="40" y="398" font-size="${size}" font-weight="900" font-style="italic" letter-spacing="-.04em" fill="${color}">${escapeSvgText(headline)}</text>
    ${card.returnText ? `<text x="44" y="486" font-size="${dollars}" letter-spacing="-.01em" font-weight="800">${total.text}</text>` : ""}
    <text x="44" y="629" font-size="24" font-weight="700">@${escapeSvgText(card.callsign)}</text>
  </svg>`;
}

const weights = [700, 800, 900] as const;
function fontCss(data?: readonly string[]) {
  if (!data) return "";
  const faces = weights.map((weight, i) => {
    const font = data[i];
    if (!font || !/^[A-Za-z0-9+/=]+$/.test(font)) return "";
    return `@font-face{font-family:Inter;font-weight:${weight};font-style:${weight === 900 ? "italic" : "normal"};src:url(data:font/woff2;base64,${font}) format("woff2")}`;
  });
  return "<style>" + faces.join("") + "</style>";
}

// SVG images cannot use document fonts. Embed the local Inter cuts on export.
let fonts: Promise<string[]> | undefined;
async function loadFonts() {
  fonts ??= Promise.all(weights.map(async weight => {
    const response = await fetch(`/social/inter/${weight}.woff2`);
    if (!response.ok) throw new Error("Could not read the card font.");
    return btoa(String.fromCharCode(...new Uint8Array(await response.arrayBuffer())));
  }));
  try { return await fonts; } catch { fonts = undefined; return undefined; }
}

async function prepareImage(source: string, maxSize = 1024, timeoutMs?: number): Promise<string> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.src = source;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (timeoutMs) {
      await Promise.race([image.decode(), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => { image.src = ""; reject(new Error("Image took too long to load.")); }, timeoutMs);
      })]);
    } else {
      await image.decode();
    }
  } finally {
    clearTimeout(timeout);
  }
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error("Image dimensions are too large.");
  const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image could not render.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** Icons from metadata may be unavailable or disallow CORS; keep the card usable. */
async function prepareCoinIcon(source: string | null | undefined): Promise<string | undefined> {
  if (!source || !/^(https:\/\/|\/(?!\/)|data:image\/(png|jpeg|webp|svg\+xml)[;,])/.test(source)) return undefined;
  try {
    return await prepareImage(source, 128, 5_000);
  } catch {
    return undefined;
  }
}

export async function pnlCardPng(card: PnlCard): Promise<Blob> {
  if (!canCreatePnlCard(card.figures)) throw new Error("PnL is incomplete. Wait for prices and history to update.");
  const [fonts, coinIcon] = await Promise.all([loadFonts(), prepareCoinIcon(card.asset?.icon_url)]);
  const svg = pnlCardSvg(card, { fonts, coinIcon });
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Card could not render. Try again.");
  context.drawImage(image, 0, 0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("Card could not render. Try again."));
  }, "image/png"));
}
