#!/usr/bin/env node
// Draws Blast's nine mouse cursors and writes them into src/components/blast-ui/cursor-images.gen.css as data
// pictures, so none is fetched on first use. `--check` writes nothing and fails when that file is stale.
// Each one is 32 x 32, the largest size Chrome and Firefox keep at the window's edge: they swap a bigger one for the
// system cursor there. One set serves dark and light.
import { readFileSync, writeFileSync } from "node:fs";

const PINK = "#ff4c98", DARK = "#0b0b10", LIT = "#fff", SHADE = "#ff7db5", END = "#ff2f86";
const HAND = "M19 26V13c0-4 6-4 6 0v8c1-3 5-3 5 1 2-3 6-1 6 2 3-1 5 1 5 4v5c0 7-5 10-12 10-5 0-8-2-11-6l-6-8c-2-4 3-7 5-4l2 2Z";
const OPEN = "M15 27 12 20c-1-4 4-5 5-2l2 6-1-12c0-4 5-4 6-1l1 12 1-13c0-4 5-4 5 0l-1 14 4-10c1-4 6-2 5 1l-3 12 3-3c3-3 7 1 4 4l-7 10c-2 4-6 5-11 4-5 0-8-2-9-6Z";
const FIST = "M15 27v-7c0-4 5-4 5-1v-3c0-4 5-4 5 0 1-4 6-3 6 1 2-3 7-1 7 3v5l2-2c3-2 6 2 3 5l-7 10c-2 3-5 4-10 4-6 0-10-3-11-8l-3-5c-2-4 1-6 3-2Z";
/** The buy mark is the site's one lightning, `BoltIcon`. */
const BOLT = /function BoltIcon[^]*? d="([^"]+)"/.exec(readFileSync(new URL("../src/components/blast-ui/Icons.tsx", import.meta.url), "utf8"))[1];

const DEFS = {
  glow: `<radialGradient id="glow"><stop stop-color="${PINK}" stop-opacity=".34"/><stop offset=".55" stop-color="${PINK}" stop-opacity=".119"/><stop offset="1" stop-color="${PINK}" stop-opacity="0"/></radialGradient>`,
  fold: `<linearGradient id="fold" x1="0" y1="0" x2="1" y2=".75"><stop stop-color="${SHADE}"/><stop offset="1" stop-color="${END}"/></linearGradient>`,
  palm: `<linearGradient id="palm" x1=".1" y1="0" x2=".85" y2="1"><stop offset=".35" stop-color="${LIT}"/><stop offset="1" stop-color="${SHADE}"/></linearGradient>`,
};

const glow = (x, y, r = 15) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#glow)"/>`;
const line = (d, { dark = 4.2, colour = LIT, width = 1.9 } = {}) =>
  `<g fill="none" stroke-linecap="round"><path d="${d}" stroke="${DARK}" stroke-width="${dark}"/><path d="${d}" stroke="${colour}" stroke-width="${width}"/></g>`;
const glove = (d, at, cuff) => `<g transform="${at}" stroke-linejoin="round" stroke-linecap="round">`
  + `<path d="${cuff}" stroke="${DARK}" stroke-width="8.6"/><path d="${cuff}" stroke="${PINK}" stroke-width="4.4"/>`
  + `<path d="${d}" fill="${DARK}" stroke="${DARK}" stroke-width="4.6"/><path d="${d}" fill="url(#palm)" stroke="${LIT}" stroke-width=".9"/></g>`;

// Two faces along a fold, from the tip to the notch.
const BLADE = "M4.6 4.6 10.8 24.6 14.9 15.6 23.9 11.6Z";
const arrow = `<g stroke-linejoin="round"><path d="${BLADE}" fill="${DARK}" stroke="${DARK}" stroke-width="5"/><path d="${BLADE}" fill="${LIT}" stroke="${LIT}" stroke-width="2.2"/>`
  + `<path d="M4.6 4.6 10.8 24.6 14.9 15.6Z" fill="${LIT}" stroke="${LIT}" stroke-width="1.4"/><path d="M4.6 4.6 14.9 15.6 23.9 11.6Z" fill="url(#fold)" stroke="url(#fold)" stroke-width="1.4"/></g>`;
const hand = glove(HAND, "translate(-1.1 -3.6) scale(.7)", "M22 44.6H37");

/** Each cursor: its drawing, the point that clicks, and the system cursor to fall back to. */
const CURSORS = {
  arrow: [glow(14, 14, 14) + arrow, 4, 4, "default"],
  hand: [glow(16, 16) + hand, 14, 5, "pointer"],
  // The press: the finger goes down and three sparks leave it.
  pressed: [glow(16, 16) + `<g transform="translate(2.2 2.6) scale(.88)">${hand}</g>`
    + line("M14.4 1.6V3.4M7.6 4.2 9 5.6M21.2 4.2 19.8 5.6", { dark: 3.6, colour: PINK }), 14, 7, "pointer"],
  // Over a buy: the same hand with the buy mark.
  buy: [glow(16, 16) + hand + `<circle cx="25" cy="24.6" r="6.6" fill="${DARK}"/><circle cx="25" cy="24.6" r="5.5" fill="${PINK}"/>`
    + `<path transform="translate(20.02 19.62) scale(.415)" d="${BOLT}" fill="${LIT}"/>`, 14, 5, "pointer"],
  text: [glow(16, 16, 11) + line("M12.6 6.6H19.4M12.6 25.4H19.4", { colour: PINK }) + line("M16 6.6V25.4"), 16, 16, "text"],
  grab: [glow(16, 16) + glove(OPEN, "translate(-2.4 -1.4) scale(.7)", "M20 43.4H33"), 16, 16, "grab"],
  grabbing: [glow(16, 16) + glove(FIST, "translate(-2.4 -3.4) scale(.7)", "M20 43.4H33"), 16, 16, "grabbing"],
  blocked: [glow(16, 16, 12) + `<circle cx="16" cy="16" r="8" fill="none" stroke="${DARK}" stroke-width="5.4"/>`
    + line("M10.6 10.6 21.4 21.4", { dark: 5.4, colour: PINK, width: 2.8 }) + `<circle cx="16" cy="16" r="8" fill="none" stroke="${LIT}" stroke-width="2.8"/>`, 16, 16, "not-allowed"],
  busy: [glow(14, 14, 14) + `<g transform="scale(.86)">${arrow}</g><circle cx="23.6" cy="23.6" r="5" fill="${DARK}" stroke="${DARK}" stroke-width="4.6"/>`
    + `<circle cx="23.6" cy="23.6" r="4.6" fill="none" stroke="${LIT}" stroke-opacity=".33" stroke-width="2.2"/>`
    + `<path d="M23.6 19a4.6 4.6 0 0 1 4.6 4.6" fill="none" stroke="${PINK}" stroke-width="2.4" stroke-linecap="round"/>`, 4, 4, "progress"],
};

function picture(body) {
  const defs = Object.entries(DEFS).filter(([id]) => body.includes(`url(#${id})`)).map(([, def]) => def).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><defs>${defs}</defs>${body}</svg>`;
  return `url("data:image/svg+xml,${svg.replaceAll('"', "'").replaceAll("#", "%23").replaceAll("<", "%3C").replaceAll(">", "%3E")}")`;
}

const target = new URL("../src/components/blast-ui/cursor-images.gen.css", import.meta.url);
const output = `/* GENERATED by apps/web/scripts/generate-cursors.mjs. Do not edit by hand: run \`npm run generate:cursors\` from apps/web. */
@media (hover: hover) and (pointer: fine) and (forced-colors: none) {
  [data-blast-ui] {
${Object.entries(CURSORS).map(([name, [body, x, y, fallback]]) => `    --blast-cursor-${name}: ${picture(body)} ${x} ${y}, ${fallback};`).join("\n")}
  }
}
`;

if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== output) throw new Error("Run npm run generate:cursors in apps/web to update the cursors.");
} else {
  writeFileSync(target, output);
}
