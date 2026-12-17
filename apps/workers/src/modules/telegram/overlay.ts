import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { burned, money } from "./context.ts";
import type { Post } from "./events.ts";
import type { scene } from "./animation.ts";

type Scene = NonNullable<ReturnType<typeof scene>>;
const fonts = fileURLToPath(new URL("../../../../../packages/server/assets/mission-control/fonts/", import.meta.url));
const art: Record<Scene, [string, string]> = {
  launch: ["NEW LAUNCH", "#ffae52"], buy: ["BUY", "#54ffaa"],
  whale: ["WHALE BUY", "#59dfff"], gold: ["WHALE BUY", "#ffcc58"],
  boost: ["BONDING", "#d9a1ff"], burn: ["BURNED", "#ff9340"], stretch: ["FINAL STRETCH", "#c5ff57"],
  target: ["TARGET HIT", "#ffd366"], graduated: ["GRADUATED", "#ffcf57"], dance: ["GRADUATED", "#ff87ed"],
};

function fit(text: string, width: number, max: number) {
  const size = Array.from(text).reduce((n, ch) => n + (/[WwMm]/.test(ch) ? 1.12 : /[1iIl.,]/.test(ch) ? .52 : .82), 0);
  return Math.min(max, Math.floor(width / size));
}

function numberLine(post: Post) {
  if (post.kind === "burn") return post.burn ? burned(post.burn) : "";
  if (post.kind === "graduated") return "100%";
  if (post.kind === "level") return `${(post.progress ?? post.level!) / 100}%`;
  if (post.kind === "opening") return "LIVE";
  if (post.kind === "launch") return "LIVE";
  return money(post.trade?.usd)?.replace(/\.00$/, "") ?? "";
}

function caption(post: Post, name: Scene) {
  if (name === "burn") return "GONE FOREVER";
  if (name === "dance") return "VICTORY DANCE";
  if (name === "graduated") return "MIGRATION CONFIRMED";
  if (name === "target") return "MIGRATION PENDING";
  if (post.kind === "level") return "TO GRADUATION";
  if (post.kind === "opening") return "OPENING ROUND";
  const first = money(post.trade?.usd, true);
  if (post.kind === "launch") return first ? `FIRST BUY  ${first}` : "ON BLAST";
  const cap = money(post.trade?.cap, true);
  return cap ? `MC  ${cap}` : "";
}

// The stepped edge and blue tiles echo the Quantum Sui launch icon.
function quantumPanel(accent: string) {
  return `<defs>
    <linearGradient id="ocean" x2="1" y2=".5">
      <stop stop-color="#062973"/><stop offset=".68" stop-color="#031335"/><stop offset="1" stop-color="#031335" stop-opacity=".3"/>
    </linearGradient>
    <pattern id="tiles" width="18" height="18" patternUnits="userSpaceOnUse">
      <rect width="16" height="16" fill="#009cff" opacity=".11"/>
    </pattern>
    <path id="panel" d="M0 0H468V90H450V180H432V270H414V360H396V432H0Z"/>
  </defs>
  <use xlink:href="#panel" fill="url(#ocean)"/>
  <use xlink:href="#panel" fill="url(#tiles)"/>
  <path fill="${accent}" d="M450 72h16v16h-16zM432 90h16v16h-16zM414 108h16v16h-16zM396 342h16v16h-16zM378 360h16v16h-16z"/>
  <path fill="#008cff" d="M432 72h16v16h-16zM414 90h16v16h-16zM378 342h16v16h-16zM360 360h16v16h-16z"/>`;
}

function header(color: string, qsui: boolean, rare: boolean, meter: boolean) {
  return `<path d="M37 27h8l-8 18h-8zm14 0h8l-8 18h-8zm14 0h8l-8 18h-8z" fill="${color}"/>
      <text x="88" y="46" font-size="24" letter-spacing="2" fill="#ffffff" transform="skewX(-11)">${qsui ? "QUANTUM SUI" : "BLAST.FUN"}</text>
      ${qsui && !meter ? `<text x="36" y="406" fill="#b9ddff" font-size="18" letter-spacing="2">POWERED BY BLAST.FUN</text>` : ""}
      ${rare ? `<g transform="translate(${qsui ? 49 : 0} 0)"><path fill="${color}" d="M266 23l4 9 9 4-9 4-4 9-4-9-9-4 9-4z"/><text x="286" y="45" font-size="22" letter-spacing="2" fill="${color}">RARE</text></g>` : ""}`;
}

export function overlay(post: Post, name: Scene, logo?: Buffer, qsui = false) {
  const [action, accent] = art[name];
  const color = qsui && name === "buy" ? "#52caff" : accent;
  const symbol = /^\$[A-Za-z0-9_]{1,16}$/.test(post.symbol) ? post.symbol : post.launch.slice(0, 8);
  if (!/^(?:\$[A-Za-z0-9_]{1,16}|0x[0-9a-f]{6})$/.test(symbol)) throw new Error("telegram.invalid_symbol");
  const rare = name === "gold" || name === "dance";
  const value = numberLine(post);
  const note = caption(post, name);
  const pct = post.kind === "graduated" ? 10000 : post.progress;
  const start = logo ? 124 : 36;
  const label = action;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="864" height="432">
    <defs><clipPath id="disc"><circle cx="71" cy="111" r="36"/></clipPath></defs>
    ${qsui ? quantumPanel(color) : ""}
    <g font-family="Inter" font-weight="900">
      ${header(color, qsui, rare, pct !== undefined && post.kind !== "trade")}
      ${logo ? `<circle cx="71" cy="111" r="40" fill="${color}"/>
        <image x="35" y="75" width="72" height="72" clip-path="url(#disc)" xlink:href="data:image/png;base64,${logo.toString("base64")}"/>` : ""}
      <text x="${start}" y="138" font-size="${fit(symbol, 441 - start, 84)}" letter-spacing="-1" fill="#fff">${symbol}</text>
      <g transform="translate(38 166) skewX(-10)">
        <path d="M0 0H366V61H0Z M372 0H381V61H372Z M387 0H392V61H387Z" fill="${color}"/>
        <text x="181" y="45" text-anchor="middle" font-size="${fit(label, 390, 46)}" fill="#070e22">${label}</text>
      </g>
      <text x="32" y="321" font-size="${fit(value, 395, 91)}" letter-spacing="-2" fill="${color}">${value}</text>
      <text x="36" y="${value ? 368 : 300}" font-size="${fit(note, 445, 35)}" fill="#ffffff">${note}</text>
      ${pct !== undefined && post.kind !== "trade" ? `<rect x="36" y="389" width="366" height="12" rx="6" fill="#445067"/>
        <rect x="36" y="389" width="${366 * Math.min(1, Math.max(0, pct / 10000))}" height="12" rx="6" fill="${color}"/>` : ""}
    </g>
  </svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: [fonts + "Inter-Black.ttf"] } }).render().asPng();
}
