import { loadFonts } from "../../social-card-fonts.ts";
import { prepareCardAvatar, prepareCoinIcon } from "../../social-card-icon.ts";
import { recordArt } from "./pnl-art.ts";
import { drawCardPng } from "./pnl-card.ts";
import type { PnlReplay } from "./pnl-replay.ts";
import { REPLAY_H, REPLAY_W } from "./PnlReplayCard.tsx";

/** X's link card is 1200 × 675 (the share upload checks it): the replay's last frame stands on the card field. */
export const SHARE_W = 1200;
export const SHARE_H = 675;
const PNG_SCALE = 6;

/** An SVG drawn into a canvas loads nothing: swap each picture for a data URL (or drop it for the initial). */
export async function exportableReplay(replay: PnlReplay): Promise<Readonly<{ replay: PnlReplay; fonts: string[] | undefined }>> {
  const [fonts, avatar, coin, marks] = await Promise.all([
    loadFonts(),
    prepareCardAvatar(replay.avatar, 72 * PNG_SCALE),
    replay.coin?.icon ? prepareCoinIcon(replay.coin.icon, 34 * PNG_SCALE) : undefined,
    Promise.all(replay.marks.map(async mark => mark.icon ? { ...mark, icon: (await prepareCoinIcon(mark.icon)) ?? null } : mark)),
  ]);
  return {
    fonts,
    replay: { ...replay, avatar: avatar ?? null, marks, coin: replay.coin ? { ...replay.coin, icon: coin ?? null } : undefined },
  };
}

/** Download the full portrait. Only a published link needs a wide preview. */
export async function replayPng(art: SVGSVGElement): Promise<Blob> {
  const width = REPLAY_W * PNG_SCALE;
  const height = REPLAY_H * PNG_SCALE;
  const card = art.cloneNode(true) as SVGSVGElement;
  card.removeAttribute("class");
  card.setAttribute("width", String(width));
  card.setAttribute("height", String(height));
  return drawCardPng(new window.XMLSerializer().serializeToString(card), width, height);
}

export async function sharePreview(url: string, filename: string): Promise<File> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Card could not render. Try again.");
  context.imageSmoothingQuality = "high";
  if (image.naturalHeight > image.naturalWidth) {
    const field = new Image();
    field.src = recordArt;
    await field.decode();
    context.drawImage(field, 0, 0, SHARE_W, SHARE_H);
    const width = Math.round(SHARE_H * REPLAY_W / REPLAY_H);
    context.drawImage(image, (SHARE_W - width) / 2, 0, width, SHARE_H);
  } else {
    context.drawImage(image, 0, 0, SHARE_W, SHARE_H);
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(new File([blob], filename, { type: "image/png" }))
    : reject(new Error("Card could not render. Try again.")), "image/png"));
}
