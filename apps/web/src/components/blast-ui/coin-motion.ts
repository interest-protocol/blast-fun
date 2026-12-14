import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { motionMode } from "../ui-libraries/motion-mode.ts";
import { instantFeedback } from "./feedback-motion.ts";
import { MOTION } from "./motion-tokens.ts";

export type CoinCue = "spawn" | "activation" | "milestone" | "graduation";
// Match the active coin without printing the full type tag in compact or presale headers.
export const detailCoins = new WeakMap<HTMLElement, string>();
const active = new Map<HTMLElement, () => void>();
const history = new Set<string>();

/** Consume events even if the coin is filtered out or there's no room for an effect.
 * A later render, scroll or view change can never spend an old event. */
export function claimCue(key: string, cue: CoinCue, threshold?: number) {
  const id = JSON.stringify([key, cue, threshold]);
  if (history.has(id)) return false;
  history.add(id);
  if (history.size > 1024) history.delete(history.values().next().value!);
  return true;
}

export function cancelCoinMotion() {
  for (const cancel of active.values()) cancel();
}

function layer(parent: HTMLElement, name: string) {
  const node = document.createElement("span");
  node.className = name;
  node.setAttribute("aria-hidden", "true");
  parent.appendChild(node);
  return node;
}

function sparks(center: HTMLElement, small: boolean, launch: boolean) {
  const directions = small ? [[-1, -.65], [.7, -1], [.85, .86]] : [[-.9, -.8], [.4, -1.1], [1, -.33], [.68, .94], [-.83, .88]];
  for (const [i, [x, y]] of directions.entries()) {
    const spark = layer(center, launch && i === 1 ? "blast-bolt" : "blast-spark");
    const distance = small ? 27 : 33;
    const move = (r: number) => `translate(${x! * r}px, ${y! * r}px)`;
    spark.animate([
      { opacity: 0, transform: move(10) + " scale(.6)" },
      { opacity: 1, transform: move(distance * .84), offset: .32 },
      { opacity: 0, transform: move(distance) + " scale(.55)" },
    ], { duration: MOTION.celebration, delay: i * 12, fill: "both" });
  }
}

function locate(row: HTMLElement) {
  const logo = row.querySelector<HTMLElement>(".k-tile, .gc-img, .lg-img, [data-coin-mark]");
  if (!logo) return null;
  const box = logo.getBoundingClientRect();
  const bounds = row.getBoundingClientRect();
  if (!box.width || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return null;
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  // During FLIP the displaced row still covers this point until the first paint.
  // Check clipping against the lane, not which sibling happens to be on top.
  const surface = row.closest("[data-coin-identity]") ?? row.parentElement;
  if (document.elementFromPoint && !surface?.contains(document.elementFromPoint(x, y))) return null;
  return { logo, x: x - bounds.left, y: y - bounds.top };
}

function reserve(row: HTMLElement, graduation: boolean, limit: number) {
  if (active.has(row) && !graduation) return false;
  active.get(row)?.();
  if (active.size >= limit) {
    if (!graduation) return false;
    active.values().next().value?.();
  }
  return true;
}

/** Attach only the lifetime of a live event to the current DOM. No persistent row prop.
 * Return visibility separately from motion intensity so sound follows its own preference. */
export function playCoinCue(row: HTMLElement, cue: CoinCue, threshold = 0) {
  if (document.hidden || behindModal(row) || row.closest("[inert]")) return false;
  const origin = locate(row);
  if (!origin) return false;
  if (!row.animate || motionMode() === "Off") return true;
  const graduation = cue === "graduation";
  const small = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  if (!reserve(row, graduation, small ? 1 : 2)) return true;
  const { logo, x, y } = origin;
  const express = motionMode() === "Full" && !instantFeedback();
  const major = graduation || cue === "spawn";
  const grid = logo.matches(".gc-img, .lg-img");
  const art = grid ? logo.querySelector<HTMLElement>("img, .lg-l") : logo;
  const effects: Animation[] = [];
  const overlay = layer(row, "blast-energy");
  overlay.dataset.cue = cue;
  if (graduation || threshold >= 9000) overlay.dataset.gold = "";
  overlay.style.setProperty("--origin-x", x + "px");
  overlay.style.setProperty("--origin-y", y + "px");
  const duration = major ? MOTION.highlight : MOTION.celebration;
  const fade = overlay.animate([{ opacity: express ? 1 : .55 }, { opacity: 0 }], { duration, easing: MOTION.background });
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    active.delete(row);
    overlay.remove();
    for (const effect of effects) effect.cancel();
    fade.onfinish = fade.oncancel = null;
    fade.cancel();
  };
  active.set(row, clean);
  fade.onfinish = fade.oncancel = clean;
  if (!express) return true;
  animateLogo(overlay, row, cue, art, small, effects);
  return true;
}

function animateLogo(overlay: HTMLElement, row: HTMLElement, cue: CoinCue, art: HTMLElement | null, small: boolean, effects: Animation[]) {
  const graduation = cue === "graduation";
  const major = graduation || cue === "spawn";
  const center = layer(overlay, "blast-origin");
  const ring = layer(center, "blast-wave");
  ring.animate([
    { transform: "scale(.8)", opacity: .9 },
    { transform: major ? "scale(1.55)" : "scale(1.2)", opacity: 0 },
  ], { duration: major ? MOTION.celebration : MOTION.expressive, easing: MOTION.enter, fill: "both" });
  if (major) sparks(center, small, graduation);
  if (cue === "spawn") {
    row.dispatchEvent(new Event("blast-spawn"));
    // The rank wrapper owns translation. Only the artwork lifts, never a trading control.
    if (art) effects.push(art.animate([
      { transform: "translateY(4px) scale(.82) rotate(-5deg)", easing: MOTION.spring },
      { transform: "translateY(-1px) scale(1.05) rotate(2deg)", offset: .55, easing: MOTION.spring },
      { transform: "none" },
    ], { duration: MOTION.expressive }));
  } else if (graduation && art) {
    effects.push(art.animate([{ transform: "none" }, { transform: "translateY(-5px) rotate(5deg)" }, { transform: "none" }],
      { duration: MOTION.expressive, easing: MOTION.enter }));
  }
}
