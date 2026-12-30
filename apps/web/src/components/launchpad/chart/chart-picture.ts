import { useRef } from "react";
import { COPY_TOAST, useToast } from "#web/components/blast-ui/Toasts.tsx";
import { copiesImages } from "#web/components/blast-ui/blocks/coin/card-sharing.ts";
import { canvasFile } from "#web/components/blast-ui/save-card.ts";

import type { ChartControls } from "./chart-model.ts";

type Pictured = Readonly<{ source: Readonly<{ symbol: string }>; marketCap: boolean; smoothed: boolean; controls: ChartControls }>;

/** Room over the plot for the coin's name, CSS px. */
const HEAD = 44;
const PAD = 14;

/** The plot under a line that says what it shows, so the picture still makes sense away from the page. */
async function drawPicture(plot: string, { source, marketCap, controls, smoothed }: Pictured): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src = plot;
  await image.decode();
  const css = getComputedStyle(document.querySelector("[data-blast-ui]") ?? document.body);
  const ratio = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight + HEAD * ratio;
  const context = canvas.getContext("2d")!;
  // The plot's own ground, so its edge never shows.
  context.drawImage(image, 0, 0, 1, 1, 0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, HEAD * ratio);
  context.scale(ratio, ratio);
  context.textBaseline = "middle";
  context.fillStyle = css.color;
  context.font = `600 16px ${css.fontFamily}`;
  const width = canvas.width / ratio;
  const symbolWidth = Math.min(context.measureText(source.symbol).width, width * .3);
  context.fillText(source.symbol, PAD, HEAD / 2, symbolWidth);
  const after = PAD + symbolWidth + 10;
  context.font = `500 13px ${css.fontFamily}`;
  context.globalAlpha = .65;
  const caption = `${marketCap ? "Market cap" : "Price"} · ${controls.interval}${smoothed ? " · Heikin Ashi" : ""}`;
  context.fillText(caption, after, HEAD / 2, Math.max(1, width - PAD - after - context.measureText("blast.fun").width - 10));
  context.textAlign = "right";
  context.fillText("blast.fun", canvas.width / ratio - PAD, HEAD / 2);
  return canvas;
}

/** Saves the chart as a PNG. `plot` is filled by the chart on screen (`ChartPicture`). */
export function useChartPicture(pictured: Pictured) {
  const plot = useRef<(() => string | null) | null>(null);
  const toast = useToast();
  const file = async () => {
    const url = plot.current?.();
    if (!url) throw new Error("The chart is not drawn yet");
    return canvasFile(await drawPicture(url, pictured), `${pictured.source.symbol.replace(/[^\p{L}\p{N}_-]/gu, "") || "coin"}-${pictured.controls.interval}.png`);
  };
  const failed = () => toast("Could not save the picture", { tone: "error" });
  const uncopied = () => toast("Could not copy the picture. Download it instead", { id: COPY_TOAST, tone: "error" });
  const save = async () => {
    const made = await file();
    const href = URL.createObjectURL(made);
    const link = Object.assign(document.createElement("a"), { href, download: made.name });
    link.click();
    // The browser reads the file after the click returns.
    window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
  };
  return {
    plot,
    download: () => void save().catch(failed),
    copy() {
      // Safari only takes a picture still being made, handed over in the press itself.
      if (!copiesImages()) return uncopied();
      navigator.clipboard.write([new ClipboardItem({ "image/png": file() })]).then(() => toast("Picture copied", { id: COPY_TOAST }), uncopied);
    },
    /** A phone's own share sheet, which also saves to Photos; a download where there is none. */
    share: () => void (async () => {
      const files = [await file()];
      if (!navigator.canShare?.({ files })) return save();
      await navigator.share({ files }).catch((error: unknown) => { if (!(error instanceof DOMException && error.name === "AbortError")) throw error; });
    })().catch(failed),
  };
}
