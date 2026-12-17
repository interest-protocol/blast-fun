import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { logoUrl, type Post } from "./events.ts";

const fonts = fileURLToPath(new URL("../../../../../packages/server/assets/mission-control/fonts/", import.meta.url));
const maxLogo = 2 * 1024 * 1024;

// Only the configured public launch store can supply pixels. No remote assets
// are resolved by the SVG renderer and no token goes to the image host.
async function download(url: string, request: typeof fetch) {
  const res = await request(url, { signal: AbortSignal.timeout(2000), redirect: "error" });
  if (!res.ok || !res.body || res.headers.get("content-type")?.split(";")[0] !== "image/webp") {
    await res.body?.cancel();
    return;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > maxLogo) return;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") return;
  const image = sharp(bytes, { limitInputPixels: 512 * 512 });
  const meta = await image.metadata();
  if (meta.format !== "webp" || meta.width !== 512 || meta.height !== 512 || (meta.pages ?? 1) !== 1) return;
  return image.png().toBuffer();
}

function star(x: number, y: number, scale: number) {
  return `<path transform="translate(${x} ${y}) scale(${scale})" d="M0 -24 Q2 -2 24 0 Q2 2 0 24 Q-2 2 -24 0 Q-2 -2 0 -24" fill="#fff"/>`;
}

// A wide banner leaves room for the caption and tap target on a phone.
function banner(post: Post, logo: Buffer) {
  const level = post.kind === "level";
  const graduated = post.kind === "graduated";
  const burn = post.kind === "burn";
  const tint = burn ? "#ff8a3d" : graduated ? "#ffe562" : level ? "#bfff53" : "#79eaff";
  const label = burn ? "BURNED" : graduated ? "GRADUATED" : post.kind === "opening" ? "OPENING ROUND" :
    !level ? "NEW LAUNCH" : post.level === 10000 ? "TARGET REACHED" : "CURVE PROGRESS";
  const title = level ? `${(post.progress ?? post.level!) / 100}%` : post.symbol;
  // Reserve extra width for wide ticker glyphs so they clear the logo ring.
  const titleWidth = title.length * 0.87 + (title.match(/[WMwm]/g)?.length ?? 0) * 0.23;
  const ticks = Array.from({ length: 60 }, (_, i) =>
    `<path d="M868 44v${i % 5 === 0 ? 13 : 6}" transform="rotate(${i * 6} 868 240)" stroke="${tint}" stroke-width="3"/>`).join("");
  const svg = `<svg width="1120" height="480" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs>
      <radialGradient id="glow"><stop stop-color="${tint}" stop-opacity=".65"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient>
      <pattern id="grid" width="38" height="38" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.7" fill="#fff" opacity=".14"/></pattern>
      <clipPath id="disc"><circle cx="868" cy="240" r="166"/></clipPath>
    </defs>
    <rect width="1120" height="480" fill="#0d111b"/>
    <circle cx="880" cy="260" r="465" fill="url(#glow)"/>
    <rect width="1120" height="480" fill="url(#grid)"/>
    <g fill="none" stroke="${tint}" opacity=".28">
      <circle cx="868" cy="240" r="223"/><circle cx="868" cy="240" r="270"/>
      <ellipse cx="868" cy="240" rx="419" ry="104" transform="rotate(-32 868 240)" stroke-width="2"/>
    </g>
    <g font-family="Inter" font-weight="900">
      <text x="74" y="91" fill="white" font-size="46" letter-spacing="-2" transform="skewX(-11)">BLAST</text>
      <path d="M238 60h3v30h-3z" fill="#59616b"/>
      <circle cx="273" cy="75" r="7" fill="${tint}"/>
      <text x="291" y="85" fill="${tint}" font-size="26" letter-spacing="3">LIVE</text>
      <text x="51" y="288" fill="white" font-size="${Math.min(165, Math.floor(570 / titleWidth))}"
        letter-spacing="-1">${title}</text>
      <text x="61" y="385" font-size="43" letter-spacing="1" fill="${tint}">${label}</text>
    </g>
    ${ticks}
    <circle cx="868" cy="240" r="171" fill="#141824" stroke="${tint}" stroke-width="5"/>
    <image x="702" y="74" width="332" height="332" clip-path="url(#disc)" xlink:href="data:image/png;base64,${logo.toString("base64")}"/>
    ${star(682, 95, 1.15)}${star(1070, 370, 0.75)}${star(638, 355, 0.6)}
  </svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: [fonts + "Inter-Black.ttf"] } }).render().asPng();
}

export async function coinLogo(post: Post, host?: string, request = fetch) {
  const url = logoUrl(post.logo, host);
  if (url) return download(url, request);
}

export async function artwork(post: Post, host?: string, request = fetch): Promise<Buffer | undefined> {
  if (post.kind === "trade" || !/^\$[A-Za-z0-9_]{1,16}$/.test(post.symbol)) return;
  const logo = await coinLogo(post, host, request);
  if (post.kind === "vesting") {
    const { lockFrame } = await import("./lock-card.ts");
    return lockFrame(post, 19, logo);
  }
  if (logo) return banner(post, logo);
}
