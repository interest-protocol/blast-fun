"use client";

import type { PnlReplay } from "./pnl-replay.ts";
import { PnlReplayArt, REPLAY_H, REPLAY_MS, REPLAY_W } from "./PnlReplayCard.tsx";

const FPS = 30;
/** The finished card stays on screen this long before the video ends. */
const HOLD_MS = 1600;

/** Prefer 1440 px, keeping the previous size available to limited hardware encoders. */
async function recordingSize() {
  if (typeof VideoEncoder === "undefined") return null;
  const { canEncodeVideo, QUALITY_HIGH } = await import("mediabunny");
  const sizes = [4, 3, 2].map(scale => ({ width: REPLAY_W * scale, height: REPLAY_H * scale }));
  const supported = await Promise.all(sizes.map(size =>
    canEncodeVideo("avc", { ...size, frameRate: FPS, quality: QUALITY_HIGH }).catch(() => false)));
  return sizes.find((_, index) => supported[index]) ?? null;
}

/**
 * The replay as an MP4: the same card, line, marks and figures the screen shows, start to end at 1×, then the last
 * frame held. Frames are drawn and encoded as fast as the device allows (no real-time wait), with exact 30 fps
 * timestamps, into a regular (not fragmented) MP4 that X and phones accept. `replay` and `fonts` come from
 * exportableReplay, so every picture and font is embedded.
 */
export async function replayVideo(replay: PnlReplay, fonts: readonly string[] | undefined, signal: AbortSignal): Promise<Blob> {
  const size = await recordingSize();
  if (!size) throw new Error("This browser can’t make video.");
  const [{ BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH }, { renderToStaticMarkup }] = await Promise.all([import("mediabunny"), import("react-dom/server")]);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: "avc", quality: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: FPS });
  try {
    if (!context) throw new Error("Video could not render.");
    await output.start();
    const frames = Math.ceil((REPLAY_MS + HOLD_MS) * FPS / 1000);
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw new DOMException("Recording stopped.", "AbortError");
      // The final hold reuses the fully drawn canvas for the remaining frames.
      if (i <= Math.ceil(REPLAY_MS * FPS / 1000)) {
        const art = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={Math.min(1, i * 1000 / FPS / REPLAY_MS)} fontData={fonts} />)
          // Drawn at the video's size, so the text and line are sharp rather than an enlarged 360px picture.
          .replace(`width="${REPLAY_W}" height="${REPLAY_H}"`, `width="${size.width}" height="${size.height}"`);
        const image = new Image();
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(art);
        // Frames go to the encoder in order, one at a time, so its backpressure paces the drawing.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop -- Each frame must be drawn and encoded before the next replaces it on the one canvas.
        await image.decode();
        context.drawImage(image, 0, 0, size.width, size.height);
      }
      await source.add(i / FPS, 1 / FPS);
    }
    await output.finalize();
    if (!output.target.buffer) throw new Error("Video could not render.");
    return new Blob([output.target.buffer], { type: "video/mp4" });
  } catch (error) {
    if (output.state === "pending" || output.state === "started") await output.cancel().catch(() => undefined);
    throw error;
  }
}
