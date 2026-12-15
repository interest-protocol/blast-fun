import { Resvg } from "@resvg/resvg-js";
import { fileURLToPath } from "node:url";
import type { Post } from "./events.ts";

const fonts = fileURLToPath(new URL("../../../../../packages/server/assets/mission-control/fonts/", import.meta.url));

// Hold the terms still. Only the shackle, confirmation ring and reflections move.
export function lockFrame(post: Post, frame: number, logo?: Buffer) {
  const lock = post.lock!;
  const tick = frame / 54;
  const lift = Math.min(1, Math.max(0, (0.24 - tick) * 12, (tick - .88) * 10));
  const pulse = Math.max(0, 1 - Math.abs(tick - .24) * 4);
  const color = "#7effce";
  const safe = (s: string) => s.replace(/[&<>]/g, "");
  const symbol = safe(post.symbol);
  const sweep = 490 + 405 * tick;
  const svg = `<svg width="864" height="432" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs>
      <radialGradient id="sky" cx="76%" cy="47%" r="66%"><stop stop-color="#104c57"/><stop offset=".55" stop-color="#102338"/><stop offset="1" stop-color="#080f21"/></radialGradient>
      <linearGradient id="steel"><stop stop-color="#346578"/><stop offset=".16" stop-color="#efffff"/><stop offset=".45" stop-color="#7ac6da"/><stop offset=".79" stop-color="#fcffff"/><stop offset="1" stop-color="#44748e"/></linearGradient>
      <linearGradient id="mint" x2=".95" y2="1"><stop stop-color="#dffff3"/><stop offset=".32" stop-color="#5dffcd"/><stop offset="1" stop-color="#05a8ac"/></linearGradient>
      <clipPath id="disc"><circle cx="658" cy="266" r="63"/></clipPath>
      <clipPath id="body"><rect x="534" y="174" width="248" height="184" rx="39"/></clipPath>
    </defs>
    <rect width="864" height="432" fill="url(#sky)"/>
    <g fill="none" stroke="${color}">
      <circle cx="658" cy="215" r="188" opacity=".14"/>
      <circle cx="658" cy="215" r="173" stroke-dasharray="2 13" stroke-width="5" opacity=".43" transform="rotate(${tick * 360} 658 215)"/>
      <circle cx="658" cy="215" r="${156 + (1-pulse)*64}" stroke-width="3" opacity="${pulse*.6}"/>
    </g>
    <g font-family="Inter" font-weight="900" fill="#ffffff">
      <path d="M42 34h9l-9 20h-9zm15 0h9l-9 20h-9zm15 0h9l-9 20h-9z" fill="${color}"/>
      <text x="100" y="53" font-size="24" letter-spacing="2" transform="skewX(-11)">BLAST.FUN</text>
      <text x="34" y="126" font-size="${Math.min(54,440/symbol.length)}">${symbol}</text>
      <g transform="translate(40 146) skewX(-10)">
        <path fill="${color}" d="M0 0h349v51H0zM356 0h9v51h-9zM372 0h9v51h-9z"/>
        <text x="174" y="37" font-size="32" fill="#071627" text-anchor="middle">${lock.dev ? "DEV VESTED" : "TOKENS LOCKED"}</text>
      </g>
      <text x="31" y="286" font-size="${Math.min(88,490/lock.display.length)}" fill="${color}">${safe(lock.display)}</text>
      <text x="36" y="338" font-size="29">${lock.plan === "Single unlock" ? "Unlocks" : "Ends"} ${safe(lock.term)}</text>
      <text x="36" y="385" font-size="23" fill="${lock.cancelable ? "#ffd26c" : "#acd6ea"}">${lock.cancelable ? "Cancelable" : "Irrevocable"} · ${safe(lock.plan)}</text>
    </g>
    <ellipse cx="663" cy="380" rx="130" ry="12" fill="#041627" opacity=".62"/>
    <path d="M588 224V141a70 70 0 0 1 140 0v49" transform="translate(0 ${-44*lift*lift})" stroke="url(#steel)" stroke-width="34" fill="none"/>
    <rect x="534" y="184" width="248" height="184" rx="39" fill="#05727d"/>
    <rect x="534" y="174" width="248" height="184" rx="39" fill="url(#mint)" stroke="#baffef" stroke-width="3"/>
    <path clip-path="url(#body)" d="M${sweep} 169h47l-109 200h-47z" fill="#fff" opacity=".34"/>
    <circle cx="658" cy="266" r="71" fill="#08182d" stroke="#dcfff6" stroke-width="4"/>
    ${logo ? `<image x="595" y="203" width="126" height="126" clip-path="url(#disc)" xlink:href="data:image/png;base64,${logo.toString("base64")}"/>` :
      '<path fill="#8affda" d="M648 272a20 20 0 1 1 20 0l6 28h-32z"/>'}
    <g opacity="${1-lift}"><circle cx="751" cy="333" r="32" fill="#08182d" stroke="${color}" stroke-width="4"/>
      <path d="M737 333l10 10 18-21" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="7"/></g>
  </svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: [fonts + "Inter-Black.ttf"] } }).render().asPng();
}

export function lockFrames(post: Post, logo?: Buffer) {
  const still = lockFrame(post, 23, logo);
  return Buffer.concat(Array.from({ length: 54 }, (_, i) =>
    i > 23 && i < 48 ? still : lockFrame(post, i, logo)));
}
