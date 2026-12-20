import { loadFonts } from "../../social-card-fonts.ts";
import { prepareCoinIcon } from "../../social-card-icon.ts";
import { CARD_DEFS, FIELD } from "./pnl-art.ts";
import type { PnlReplay } from "./pnl-replay.ts";
import { REPLAY_H, REPLAY_W } from "./PnlReplayCard.tsx";

/** X's link card is 1200 × 675 (the share upload checks it): the replay's last frame stands on the card field. */
export const SHARE_W = 1200;
export const SHARE_H = 675;
const MARGIN = 36;

/** An SVG drawn into a canvas loads nothing: swap each picture for a data URL (or drop it for the initial). */
export async function exportableReplay(replay: PnlReplay): Promise<Readonly<{ replay: PnlReplay; fonts: string[] | undefined }>> {
  const [fonts, avatar, coin, marks] = await Promise.all([
    loadFonts(),
    prepareCoinIcon(replay.avatar),
    replay.coin?.icon ? prepareCoinIcon(replay.coin.icon) : undefined,
    Promise.all(replay.marks.map(async mark => mark.icon ? { ...mark, icon: (await prepareCoinIcon(mark.icon)) ?? null } : mark)),
  ]);
  return {
    fonts,
    replay: { ...replay, avatar: avatar ?? null, marks, coin: replay.coin ? { ...replay.coin, icon: coin ?? null } : undefined },
  };
}

/** The last frame, already on the page with embedded fonts and pictures, as the 1200 × 675 PNG to share. */
export async function replayPng(art: SVGSVGElement): Promise<Blob> {
  const height = SHARE_H - MARGIN * 2;
  const width = Math.round(height * REPLAY_W / REPLAY_H);
  const card = art.cloneNode(true) as SVGSVGElement;
  card.removeAttribute("class");
  for (const [name, value] of Object.entries({ x: (SHARE_W - width) / 2, y: MARGIN, width, height })) card.setAttribute(name, String(value));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_W}" height="${SHARE_H}" viewBox="0 0 ${SHARE_W} ${SHARE_H}"><defs>${CARD_DEFS}</defs>${FIELD}${new XMLSerializer().serializeToString(card)}</svg>`;
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Card could not render. Try again.");
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Card could not render. Try again.")), "image/png"));
}
