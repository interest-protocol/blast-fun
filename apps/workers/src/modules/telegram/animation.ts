import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Post } from "./events.ts";

// Stable across retries, restarts and independent dry runs of the same event.
function rare(post: Post) {
  const hash = createHash("sha256").update(`${post.launch}/${post.source}`).digest();
  return hash.readUInt32BE() % 20 === 0;
}

export function scene(post: Post) {
  switch (post.kind) {
    case "launch":
    case "opening": return "launch";
    case "graduated": return rare(post) ? "dance" : "graduated";
    case "level": return post.level === 10000 ? "target" : post.level === 9000 ? "stretch" : "boost";
    case "trade":
      return tradeScene(post);
  }
}

function tradeScene(post: Post) {
  if (post.trade?.side === "sell") return "sell";
  if (post.trade?.side !== "buy") return;
  if ((post.trade.buyUsd ?? 0) >= 5000) return rare(post) ? "gold" : "whale";
  return "buy";
}

// Only the packaged clip and a locally rendered PNG reach the encoder.
// The child has no bot token, database credentials or network inputs.
export function encode(file: string, panel: Buffer): Promise<Buffer> {
  const args = [
    "-v", "error", "-nostdin", "-threads", "1", "-protocol_whitelist", "file", "-i", file,
    "-threads", "1", "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0",
    "-filter_complex_threads", "1", "-filter_complex", "[0:v][1:v]overlay=0:0",
    "-an", "-c:v", "libx264", "-threads", "1", "-preset", "veryfast", "-crf", "22", "-bf", "0",
    "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    "-f", "mp4", "pipe:1",
  ];
  return new Promise((resolve, reject) => {
    const child = execFile("ffmpeg", args, {
      env: { PATH: process.env.PATH }, encoding: "buffer", timeout: 5000,
      killSignal: "SIGKILL", maxBuffer: 3 * 1024 * 1024,
    }, (error, output) => {
      if (error || !output.length) reject(new Error("telegram.encoder_failed"));
      else resolve(output);
    });
    child.stdin?.on("error", () => child.kill("SIGKILL"));
    child.stdin?.end(panel);
  });
}

export async function animation(post: Post, host?: string) {
  const name = scene(post);
  if (!name) return;
  const { overlay } = await import("./overlay.ts");
  const file = fileURLToPath(new URL(`../../../../../packages/server/assets/telegram/${name}.mp4`, import.meta.url));
  const logo = host && post.logo ? await import("./artwork.ts").then(({ coinLogo }) => coinLogo(post, host)).catch(() => undefined) : undefined;
  return { animation: await encode(file, overlay(post, name, logo)) };
}
