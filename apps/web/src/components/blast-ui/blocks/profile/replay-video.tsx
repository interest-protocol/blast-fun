"use client";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { PnlReplay } from "./pnl-replay.ts";
import { PnlReplayArt, REPLAY_H, REPLAY_MS, REPLAY_W } from "./PnlReplayCard.tsx";

/** Twice the card's own size: sharp on a phone, small enough to draw each frame in time. */
const SCALE = 2;
const FRAME_MS = 1000 / 30;
/** The finished card stays on screen this long before the video ends. */
const HOLD_MS = 1600;
/** X and phones play MP4; Firefox records only WebM, which still downloads and plays. */
const TYPES = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

/** The recording type this browser supports, or null when it can't record a canvas at all. */
export function replayVideoType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return TYPES.find(type => MediaRecorder.isTypeSupported(type)) ?? null;
}

export const videoExtension = (type: string) => type.startsWith("video/mp4") ? "mp4" : "webm";

async function paint(context: CanvasRenderingContext2D, art: SVGSVGElement) {
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(art));
  await image.decode();
  context.drawImage(image, 0, 0, REPLAY_W * SCALE, REPLAY_H * SCALE);
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/**
 * Plays the replay once, start to end at 1×, into a video: the same card, line, marks and figures the screen shows,
 * then holds the last frame. It records in real time, so it takes as long as it plays (about six seconds).
 * `replay` and `fonts` come from exportableReplay, so every picture and font is embedded.
 */
export async function replayVideo(replay: PnlReplay, fonts: readonly string[] | undefined, signal: AbortSignal): Promise<Blob> {
  const type = replayVideoType();
  if (!type) throw new Error("This browser can’t record video.");
  const host = document.createElement("div");
  const root = createRoot(host);
  const canvas = document.createElement("canvas");
  canvas.width = REPLAY_W * SCALE;
  canvas.height = REPLAY_H * SCALE;
  canvas.setAttribute("aria-hidden", "true");
  // Safari records only a canvas in the document; it sits off screen.
  for (const [name, value] of [["position", "fixed"], ["top", "0"], ["left", "-200vw"], ["pointer-events", "none"]]) canvas.style.setProperty(name, value);
  document.body.append(canvas);
  const context = canvas.getContext("2d");
  const stream = canvas.captureStream(30);
  try {
    if (!context) throw new Error("Video could not render.");
    const frame = (progress: number) => {
      flushSync(() => root.render(<PnlReplayArt replay={replay} progress={progress} fontData={fonts} />));
      const art = host.querySelector("svg");
      if (!art) throw new Error("Video could not render.");
      art.setAttribute("width", String(REPLAY_W * SCALE));
      art.setAttribute("height", String(REPLAY_H * SCALE));
      return art;
    };
    await paint(context, frame(0));
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", event => { if (event.data.size) chunks.push(event.data); });
    const stopped = new Promise(resolve => recorder.addEventListener("stop", resolve, { once: true }));
    recorder.start();
    const start = performance.now();
    let drawn = start;
    for (;;) {
      await nextFrame();
      if (signal.aborted) break;
      const now = performance.now();
      if (now - drawn < FRAME_MS - 2) continue;
      drawn = now;
      await paint(context, frame(Math.min(1, (now - start) / REPLAY_MS)));
      if (now - start >= REPLAY_MS + HOLD_MS) break;
    }
    recorder.stop();
    await stopped;
    if (signal.aborted) throw new DOMException("Recording stopped.", "AbortError");
    return new Blob(chunks, { type: type.split(";")[0] });
  } finally {
    for (const track of stream.getTracks()) track.stop();
    root.unmount();
    canvas.remove();
  }
}
