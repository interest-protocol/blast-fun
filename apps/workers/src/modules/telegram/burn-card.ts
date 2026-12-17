import { Resvg } from "@resvg/resvg-js";
import { fileURLToPath } from "node:url";
import { burned } from "./context.ts";
import type { Post } from "./events.ts";

const fonts = fileURLToPath(new URL("../../../../../packages/server/assets/mission-control/fonts/", import.meta.url));
const LOOP = 48;

// Deterministic embers: every frame is a pure function of its position in the loop,
// so the clip repeats without a seam and retries render the same pixels.
const embers = Array.from({ length: 22 }, (_, i) => ({
  x: 540 + ((i * 97) % 250), speed: 1 + (i % 3), phase: (i * 0.137) % 1,
  size: 2.5 + (i % 4) * 1.4, drift: ((i * 53) % 40) - 20,
}));

function flame(tick: number, cx: number, base: number, scale: number, gradient: string, lag: number) {
  const sway = Math.sin((tick + lag) * Math.PI * 4) * 11 * scale;
  const rise = 1 + Math.sin((tick + lag) * Math.PI * 6) * 0.06;
  const h = 200 * scale * rise;
  const w = 74 * scale;
  return `<path fill="url(#${gradient})" d="M${cx} ${base}C${cx - w * 1.15} ${base - h * .25} ${cx - w * .5} ${base - h * .55} ${cx + sway * .4} ${base - h}
    C${cx + w * .2} ${base - h * .58} ${cx + w * 1.2} ${base - h * .45} ${cx + w * .95} ${base - h * .12}C${cx + w * .8} ${base - h * .02} ${cx + w * .3} ${base} ${cx} ${base}Z"/>`;
}

export function burnFrame(post: Post, frame: number, logo?: Buffer, qsui = false) {
  const burn = post.burn;
  const amount = burn ? burned(burn) : "";
  if (!amount) throw new Error("telegram.invalid_burn");
  const tick = (frame % LOOP) / LOOP;
  const symbol = /^\$[A-Za-z0-9_]{1,16}$/.test(post.symbol) ? post.symbol : post.launch.slice(0, 8);
  if (!/^(?:\$[A-Za-z0-9_]{1,16}|0x[0-9a-f]{6})$/.test(symbol)) throw new Error("telegram.invalid_symbol");
  const ticker = symbol.startsWith("$") ? symbol.slice(1) : "";
  const color = "#ff9340";
  const glow = 0.55 + Math.sin(tick * Math.PI * 4) * 0.12;
  const sparks = embers.map((e) => {
    const t = (tick * e.speed + e.phase) % 1;
    const x = e.x + e.drift * t + Math.sin((t + e.phase) * Math.PI * 6) * 9;
    const y = 372 - t * 330;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(e.size * (1 - t * .7)).toFixed(2)}" fill="${t < .5 ? "#ffd27a" : "#ff6a2a"}" opacity="${(Math.sin(t * Math.PI) * .95).toFixed(2)}"/>`;
  }).join("");
  const svg = `<svg width="864" height="432" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs>
      <radialGradient id="sky" cx="76%" cy="62%" r="70%"><stop stop-color="#5a1c0b"/><stop offset=".5" stop-color="#2a0f12"/><stop offset="1" stop-color="#0b0710"/></radialGradient>
      <radialGradient id="heat" cx="50%" cy="100%" r="80%"><stop stop-color="#ffb347" stop-opacity="${glow}"/><stop offset="1" stop-color="#ff4d1a" stop-opacity="0"/></radialGradient>
      <linearGradient id="outer" x1="0" y1="1" x2="0" y2="0"><stop stop-color="#d1230d"/><stop offset=".6" stop-color="#ff6a1f"/><stop offset="1" stop-color="#ffb347"/></linearGradient>
      <linearGradient id="inner" x1="0" y1="1" x2="0" y2="0"><stop stop-color="#ff8a1f"/><stop offset=".55" stop-color="#ffc94a"/><stop offset="1" stop-color="#fff2b0"/></linearGradient>
      <clipPath id="disc"><circle cx="665" cy="262" r="62"/></clipPath>
    </defs>
    <rect width="864" height="432" fill="url(#sky)"/>
    <ellipse cx="665" cy="400" rx="330" ry="210" fill="url(#heat)"/>
    ${qsui ? `<path fill="#0a3a8c" opacity=".35" d="M0 0H468V70H0z"/>` : ""}
    <g font-family="Inter" font-weight="900" fill="#ffffff">
      <path d="M42 34h9l-9 20h-9zm15 0h9l-9 20h-9zm15 0h9l-9 20h-9z" fill="${qsui ? "#52caff" : color}"/>
      <text x="100" y="53" font-size="24" letter-spacing="2" transform="skewX(-11)">${qsui ? "QUANTUM SUI" : "BLAST.FUN"}</text>
      <text x="34" y="126" font-size="${Math.min(54, 440 / symbol.length)}">${symbol}</text>
      <g transform="translate(40 146) skewX(-10)">
        <path fill="${color}" d="M0 0h349v51H0zM356 0h9v51h-9zM372 0h9v51h-9z"/>
        <text x="174" y="37" font-size="32" fill="#2a0c05" text-anchor="middle">BURNED</text>
      </g>
      <text x="31" y="298" font-size="${Math.min(100, 470 / amount.length * 1.4)}" fill="${color}">${amount}</text>
      <text x="36" y="342" font-size="29">${ticker ? ticker + " " : ""}gone forever</text>
      <text x="36" y="385" font-size="23" fill="#ffc9a1">Removed from supply</text>
    </g>
    ${flame(tick, 665, 400, 1.6, "outer", 0)}
    ${flame(tick, 665, 400, 1.15, "inner", .21)}
    <circle cx="665" cy="262" r="70" fill="#1a0b10" stroke="#ffd9a8" stroke-width="4"/>
    ${logo ? `<image x="603" y="200" width="124" height="124" clip-path="url(#disc)" xlink:href="data:image/png;base64,${logo.toString("base64")}"/>` :
      `<path fill="#ffb347" d="M665 220c18 22 28 36 28 54a28 28 0 0 1-56 0c0-12 6-20 14-30 3 10 8 14 14 14-6-14-4-24 0-38z"/>`}
    ${sparks}
  </svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: [fonts + "Inter-Black.ttf"] } }).render().asPng();
}

export function burnFrames(post: Post, logo?: Buffer, qsui = false) {
  return Buffer.concat(Array.from({ length: LOOP }, (_, i) => burnFrame(post, i, logo, qsui)));
}
