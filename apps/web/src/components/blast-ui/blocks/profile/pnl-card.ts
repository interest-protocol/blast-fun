import { prepareCardAvatar, prepareCoinIcon } from "../../social-card-icon.ts";
import { loadFonts, fontCss } from "../../social-card-fonts.ts";
import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import type { PnlAsset, PnlFigures } from "@blast/core/web/contracts/pnl.ts";
import { canCreatePnlCard, pnlFigure } from "./pnl-model.ts";

import { escapeSvgText } from "@blast/core/web/card-brand.ts";
import { CARD_DEFS, COIN_FADE, FIELD, LOCKUP, PORTFOLIO_FADE } from "./pnl-art.ts";
import { chart, executionSeries } from "./pnl-chart.ts";

export type PnlCard = Readonly<{
  callsign: string;
  avatar?: string | null;
  figures: PnlFigures;
  wallet?: boolean;
  days?: 7 | 30;
  values?: readonly number[];
  period?: "Open trade" | "Last closed trade" | "Since launch";
  returnText?: string | null;
  asset?: PnlAsset;
  mark?: number;
  /**
   * What an approximate total leaves out, in the profile badge's words ("Skips BCAT, NPCS and 4 more"). The card
   * then reads the total as the profile does, "≈ +$480.00", and prints this line under it.
   */
  note?: string;
}>;

/** The total as the record reads it: "≈" before a figure that skips coins. */
export function cardTotal(card: PnlCard): string {
  const text = pnlFigure(card.figures.total_usd).text;
  return card.note === undefined ? text : "≈\u00a0" + text;
}

export function pnlCardDescription(card: PnlCard): string {
  const { callsign, asset, wallet, period, days, returnText, note } = card;
  if (asset && period) return `@${callsign} · $${asset.symbol} · ${period} · ${cardTotal(card)}${returnText ? " · " + returnText : ""}`;
  return `@${callsign} · ${asset ? `$${asset.symbol}` : wallet ? "Wallet" : "Account"} PnL ${days ? days + " days" : "since launch"} ${cardTotal(card)}.${asset?.tracked_balance === "0" ? " Closed position." : ""}${note ? " " + note + "." : ""}`;
}

// Inter 900 italic advances from Blast_social_cards_v2/source/pnl_card.js.
const widths: Record<string, number> = {
  "0": .642, "1": .373, "2": .59, "3": .598, "4": .65, "5": .581, "6": .605, "7": .539,
  "8": .602, "9": .606, "+": .638, "−": .638, "-": .638, "%": .978, ".": .226, ",": .226, "$": .645,
};

export function width(text: string) {
  return [...text].reduce((sum, c) => sum + (widths[c] ?? .6), 0);
}

export function fitText(text: string, room: number, max: number) {
  return Math.min(max, room / Math.max(1, [...text].reduce((n, c) => n + (/[MW@%]/.test(c) ? 1.07 : .77), 0)));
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

export function pnlCardSvg(card: PnlCard, options: { coinIcon?: string; avatar?: string; fonts?: readonly string[]; scale?: number } = {}): string {
  if (!canCreatePnlCard(card.figures)) throw new Error("PnL is incomplete. Wait for prices and history to update.");
  const total = pnlFigure(card.figures.total_usd);
  const color = total.tone === "up" ? pnlPaint.gain : total.tone === "down" ? pnlPaint.loss : pnlPaint.ink;
  const headline = card.returnText ?? cardTotal(card);
  const size = Math.min(204, Math.floor((total.tone === "up" ? 840 : 490) / width(headline)));
  const dollarText = cardTotal(card);
  const dollars = Math.min(52, Math.floor(456 / (width(dollarText) + .04 * dollarText.length)));
  const line = card.asset ? executionSeries(card.asset, card.period, card.mark) : { portfolio: true, values: card.values ?? [] };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${1200 * (options.scale ?? 1)}" height="${675 * (options.scale ?? 1)}" viewBox="0 0 1200 675" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" fill="${pnlPaint.ink}">
    <defs>${options.fonts ? `<style>${fontCss(options.fonts)}</style>` : ""}${CARD_DEFS}${card.asset ? COIN_FADE : PORTFOLIO_FADE}</defs>
    ${FIELD}${chart(line, color, 44 + size * width(headline))}${LOCKUP}
    ${identity(card, options.coinIcon)}
    <text x="40" y="398" font-size="${size}" font-weight="900" font-style="italic" letter-spacing="-.04em" fill="${color}">${escapeSvgText(headline)}</text>
    ${card.returnText ? `<text x="44" y="486" font-size="${dollars}" letter-spacing="-.01em" font-weight="800">${escapeSvgText(dollarText)}</text>` : ""}
    ${card.note ? `<text x="44" y="525" font-size="24" font-weight="700" fill="${pnlPaint.subtle}">${escapeSvgText(card.note)}</text>` : ""}
    <circle cx="100" cy="601" r="56" fill="${pnlPaint.tile}"/>
    ${options.avatar ? `<clipPath id="profileFace"><circle cx="100" cy="601" r="56"/></clipPath><image href="${escapeSvgText(options.avatar)}" x="44" y="545" width="112" height="112" preserveAspectRatio="xMidYMid slice" clip-path="url(#profileFace)"/>`
      : `<text x="100" y="620" font-size="54" font-weight="800" text-anchor="middle">${escapeSvgText([...card.callsign][0]?.toUpperCase() ?? "?")}</text>`}
    <text x="176" y="616" font-size="${fitText("@" + card.callsign, 376, 46)}" font-weight="700">@${escapeSvgText(card.callsign)}</text>
  </svg>`;
}

export async function pnlCardPng(card: PnlCard): Promise<Blob> {
  if (!canCreatePnlCard(card.figures)) throw new Error("PnL is incomplete. Wait for prices and history to update.");
  const [fonts, coinIcon, avatar] = await Promise.all([loadFonts(), prepareCoinIcon(card.asset?.icon_url, 160), prepareCardAvatar(card.avatar, 336)]);
  const svg = pnlCardSvg(card, { fonts, coinIcon, avatar, scale: 3 });
  return drawCardPng(svg, 3600, 2025);
}

/** Set the SVG's intrinsic size before decoding so text and curves rasterize at the export resolution. */
export async function drawCardPng(svg: string, width: number, height: number): Promise<Blob> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Card could not render. Try again.");
  context.drawImage(image, 0, 0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("Card could not render. Try again."));
  }, "image/png"));
}
