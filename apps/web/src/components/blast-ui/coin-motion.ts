import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { motionMode } from "../ui-libraries/motion-mode.ts";
import { instantFeedback } from "./feedback-motion.ts";
import { EASE_IN_OUT, MOTION } from "./motion-tokens.ts";
import { takeDeparture } from "./use-rank-motion.ts";

export type CoinCue = "spawn" | "activation" | "milestone" | "graduation";
// Match the active coin without printing the full type tag in compact or presale headers.
export const detailCoins = new WeakMap<HTMLElement, string>();
/** How long a graduate, or the name of the lane that took it, stays gold. */
const GOLD_MS = 1_800;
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

/** How far a rank move holds the row from its own place right now. */
function rankOffset(row: HTMLElement) {
  const [x = 0, y = 0] = (getComputedStyle(row).translate ?? "").split(" ").map((part) => Number.parseFloat(part) || 0);
  return { x, y };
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
  // Check clipping against the lane, not which sibling happens to be on top, and at the
  // row's own place: a new row starts its slide under the lane's heading.
  const slid = rankOffset(row);
  const surface = row.closest("[data-coin-identity]") ?? row.parentElement;
  if (document.elementFromPoint && !surface?.contains(document.elementFromPoint(x - slid.x, y - slid.y))) return null;
  return { logo, x: x - bounds.left, y: y - bounds.top };
}

/**
 * While a coin crosses the page, a press where it is drawn does nothing. Its own place is moving, and the coin under it
 * is not the one the reader sees. A press counts from its start: one that began on the crossing coin ends as nothing,
 * also when that coin has moved on by then. Returns the call for when it has landed.
 */
function guardCrossing(row: HTMLElement): () => void {
  const guard = new AbortController();
  let crossing = true;
  let began = false;
  const covered = ({ clientX, clientY }: MouseEvent) => {
    if (!crossing) return false;
    const box = row.getBoundingClientRect();
    return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
  };
  const onPress = (event: PointerEvent | MouseEvent) => {
    const starts = event.type === "pointerdown";
    // The keyboard and a screen reader press the coin they are on, wherever it is drawn.
    if (!starts && event.detail === 0) return;
    const hit = covered(event) || (!starts && began);
    began = starts && hit;
    if (!crossing && !began) guard.abort();
    // Only a coin's controls: a menu or a heading over the crossing coin keeps its press.
    if (!hit || !(event.target instanceof Element) || !event.target.closest("[data-list-row]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ["pointerdown", "click"] as const) window.addEventListener(type, onPress, { capture: true, signal: guard.signal });
  return () => {
    crossing = false;
    if (!began) guard.abort();
  };
}

/** A graduate stays gold where it stood in Bonding, then crosses to its place in Graduated. */
function travel(row: HTMLElement, effects: Animation[]) {
  const from = takeDeparture(row.dataset.listRow ?? "");
  if (!from || from.top < 0 || from.top > innerHeight || from.left < 0 || from.left > innerWidth) return;
  const to = row.getBoundingClientRect();
  // The rank motion may have the row part of the way in already.
  const { x, y } = rankOffset(row);
  const there = `${from.left - to.left + x}px ${from.top - to.top + y}px`;
  // The pointer passes through it, so no list takes a coin on the move as the one being pointed at.
  const above = { opacity: 1, zIndex: 3, pointerEvents: "none" };
  const crossing = row.animate([
    { ...above, translate: there },
    { ...above, translate: there, offset: .35, easing: EASE_IN_OUT },
    { ...above, translate: "0 0" },
  ], { duration: MOTION.highlight });
  crossing.onfinish = crossing.oncancel = guardCrossing(row);
  effects.push(crossing);
}

/** Lights the name of a lane that took a coin the reader can't see land: a phone's Graduated button, or a column's heading. */
export function lightLane(lane: string) {
  if (document.hidden || motionMode() === "Off") return;
  for (const sign of document.querySelectorAll<HTMLElement>(`[data-lane-sign="${lane}"]`)) {
    if (!sign.animate || !sign.getClientRects().length || behindModal(sign)) continue;
    const light = layer(sign, "blast-lane-light");
    const glow = light.animate([{ opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { duration: GOLD_MS, easing: MOTION.background });
    glow.onfinish = glow.oncancel = () => light.remove();
  }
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

/** The row's own light: a graduate holds it on its way over, a launch for a moment, and the rest fade at once. */
function shine(overlay: HTMLElement, cue: CoinCue, opacity: number) {
  const hold = { graduation: .7, spawn: .4, activation: 0, milestone: 0 }[cue];
  const duration = { graduation: GOLD_MS, spawn: MOTION.highlight, activation: MOTION.celebration, milestone: MOTION.celebration }[cue];
  return overlay.animate([{ opacity }, ...(hold ? [{ opacity, offset: hold }] : []), { opacity: 0 }], { duration, easing: MOTION.background });
}

/** Attach only the lifetime of a live event to the current DOM. No persistent row prop.
 * `stay`: a graduate lights up in its new place without crossing over, because Blast mode trades on a press anywhere on a coin.
 * Return visibility separately from motion intensity so sound follows its own preference. */
export function playCoinCue(row: HTMLElement, cue: CoinCue, threshold = 0, stay = false) {
  if (document.hidden || behindModal(row) || row.closest("[inert]")) return false;
  const origin = locate(row);
  if (!origin) return false;
  if (!row.animate || motionMode() === "Off") return true;
  const graduation = cue === "graduation";
  const small = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  if (!reserve(row, graduation, small ? 1 : 2)) return true;
  const { logo, x, y } = origin;
  const express = motionMode() === "Full" && !instantFeedback();
  const grid = logo.matches(".gc-img, .lg-img");
  const art = grid ? logo.querySelector<HTMLElement>("img, .lg-l") : logo;
  const effects: Animation[] = [];
  const overlay = layer(row, "blast-energy");
  overlay.dataset.cue = cue;
  if (graduation || threshold >= 9000) overlay.dataset.gold = "";
  overlay.style.setProperty("--origin-x", x + "px");
  overlay.style.setProperty("--origin-y", y + "px");
  const fade = shine(overlay, cue, express ? 1 : .55);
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
  if (graduation && !stay) travel(row, effects);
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
