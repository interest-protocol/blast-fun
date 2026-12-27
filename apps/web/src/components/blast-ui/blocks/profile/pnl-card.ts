import { prepareCardAvatar, prepareCoinIcon } from "../../social-card-icon.ts";
import { loadFonts, fontCss } from "../../social-card-fonts.ts";
import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import type { PnlAsset, PnlFigures } from "@blast/core/web/contracts/pnl.ts";
import { canCreatePnlCard, pnlFigure } from "./pnl-model.ts";

import { escapeSvgText } from "@blast/core/web/card-brand.ts";
import { LOCKUP } from "./pnl-art.ts";
import { chart, executionSeries } from "./pnl-chart.ts";

export type PnlCard = Readonly<{
  callsign: string;
  avatar?: string | null;
  figures: PnlFigures;
  /** One wallet's result, by its address, rather than the account's across its linked wallets. */
  wallet?: string;
  days?: 7 | 30;
  values?: readonly number[];
  period?: "Open trade" | "Last closed trade" | "Since launch";
  returnText?: string | null;
  asset?: PnlAsset;
  /** The account's coins, for the pictures on a portfolio's trades. */
  coins?: readonly Pick<PnlAsset, "coin_type" | "icon_url">[];
  mark?: number;
  /** Only the return is told, and no amount of money. Needs `returnText`. */
  noAmounts?: true;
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

/** Whose result it is: a coin's, a wallet's or the whole account's. */
function subjectOf(asset: PnlCard["asset"], wallet: PnlCard["wallet"]): string {
  if (asset) return `$${asset.symbol}${wallet ? " · Wallet" : ""}`;
  return wallet ? "Wallet" : "Account";
}

export function pnlCardDescription(card: PnlCard): string {
  const { callsign, asset, wallet, period, days, returnText, note } = card;
  const subject = subjectOf(asset, wallet);
  if (card.noAmounts) return `@${callsign} · ${subject} · ${period ?? "PnL"} · ${returnText}`;
  if (asset && period) return `@${callsign} · ${subject} · ${period} · ${cardTotal(card)}${returnText ? " · " + returnText : ""}`;
  return `@${callsign} · ${subject} PnL ${days ? days + " days" : "since launch"} ${cardTotal(card)}.${asset?.tracked_balance === "0" ? " Closed position." : ""}${note ? " " + note + "." : ""}`;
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

function identity({ asset, days, period, wallet }: PnlCard, icon?: string) {
  if (!asset) return `<text x="44" y="98" font-size="36" font-weight="800" letter-spacing=".02em">${wallet ? "WALLET" : "PORTFOLIO"}${days ? " · " + days + "D" : ""}</text>`;
  if (icon && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(icon)) throw new Error("Use a prepared card image.");
  const image = icon
    ? `<image href="${icon}" x="44" y="59" width="52" height="52" preserveAspectRatio="xMidYMid slice" clip-path="url(#cic)"/>`
    : `<text x="70" y="94" font-size="26" font-weight="800" text-anchor="middle">${escapeSvgText([...asset.symbol][0]?.toUpperCase() ?? "?")}</text>`;
  const name = "$" + asset.symbol.replace(/^\$/, "");
  const tag = [wallet && "Wallet", days ? days + "D" : period].filter(Boolean).join(" · ");
  const size = Math.min(36, Math.floor((tag ? 360 : 560) / Math.max(1, [...name].length)));
  return `<rect x="44" y="59" width="52" height="52" rx="26" fill="${pnlPaint.tile}"/>${image}
    <text x="114" y="98" font-size="${size}" font-weight="800" letter-spacing="-.01em">${escapeSvgText(name)}${tag ? `<tspan dx="16" font-size="22" font-weight="700" fill="${pnlPaint.subtle}">${escapeSvgText(tag)}</tspan>` : ""}</text>`;
}

export function pnlCardSvg(card: PnlCard, options: { coinIcon?: string; avatar?: string; fonts?: readonly string[]; scale?: number } = {}): string {
  if (!canCreatePnlCard(card.figures)) throw new Error("PnL is incomplete. Wait for prices and history to update.");
  const total = pnlFigure(card.figures.total_usd);
  const color = total.tone === "up" ? pnlPaint.gain : total.tone === "down" ? pnlPaint.loss : pnlPaint.ink;
  const headline = (card.asset || card.noAmounts) && card.returnText ? card.returnText : cardTotal(card);
  const secondary = !card.noAmounts && card.returnText && (card.asset ? cardTotal(card) : card.returnText);
  const line = card.asset ? executionSeries(card.asset, card.period, card.mark) : { values: card.values ?? [] };
  const plot = chart(line, color);
  const room = plot ? 555 : 1080;
  const size = Math.min(204, Math.floor(room / width(headline)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${1200 * (options.scale ?? 1)}" height="${675 * (options.scale ?? 1)}" viewBox="0 0 1200 675" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" fill="${pnlPaint.ink}">
    <defs>${options.fonts ? `<style>${fontCss(options.fonts)}</style>` : ""}<clipPath id="cic"><circle cx="70" cy="85" r="26"/></clipPath></defs>
    <rect width="1200" height="675" fill="${pnlPaint.canvas}"/>
    ${identity(card, options.coinIcon)}
    <text x="40" y="350" font-size="${size}" font-weight="900" font-style="italic" letter-spacing="-.02em" fill="${color}">${escapeSvgText(headline)}</text>
    ${secondary ? `<text x="44" y="428" font-size="${fitText(secondary, room, 52)}" font-weight="700">${escapeSvgText(secondary)}</text>` : ""}
    ${card.note ? `<text x="44" y="482" font-size="${fitText(card.note, room, 28)}" font-weight="700" fill="${pnlPaint.subtle}">${escapeSvgText(card.note)}</text>` : ""}
    ${plot}
    <path d="M44 512H1156" stroke="${pnlPaint.ink}" stroke-opacity=".14" stroke-width="2"/>
    <g transform="translate(890 574) scale(1.3) translate(-44 -44)">${LOCKUP}</g>
    <circle cx="100" cy="601" r="56" fill="${pnlPaint.tile}"/>
    ${options.avatar ? `<clipPath id="profileFace"><circle cx="100" cy="601" r="56"/></clipPath><image href="${escapeSvgText(options.avatar)}" x="44" y="545" width="112" height="112" preserveAspectRatio="xMidYMid slice" clip-path="url(#profileFace)"/>`
      : `<text x="100" y="620" font-size="54" font-weight="800" text-anchor="middle">${escapeSvgText([...card.callsign][0]?.toUpperCase() ?? "?")}</text>`}
    <text x="176" y="616" font-size="${fitText("@" + card.callsign, 664, 46)}" font-weight="700">${escapeSvgText("@" + card.callsign)}</text>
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
