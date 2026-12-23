/**
 * What the page can say with a sound, and the one rule that decides which of
 * them a press answers with. Pure data and functions: `feel-mount.ts` turns a
 * DOM event into a signal, and `clipOf` names the clip it plays.
 *
 * The open coin's market is not here: `trade-sound.ts` turns its trades into sound.
 */

import type { SoundClip } from "./sound-clips.ts";

/**
 * `buy`, `sell`, `land`, `claim` and `error` answer the reader's own transactions. `tick` climbs with a
 * held button's charge; `toggle` and `follow` answer in two directions.
 */
export type FeelSignal =
  | Readonly<{ kind: "buy" | "sell" | "land" | "claim" | "error" | "notification" | "graduation" | "tap" | "navigate" | "fire" | "open" | "close" | "expand" | "collapse" }>
  | Readonly<{ kind: "tick"; level: number }>
  | Readonly<{ kind: "toggle"; on: boolean }>
  | Readonly<{ kind: "follow"; on: boolean }>;

export type FeelSignalKind = FeelSignal["kind"];

const CLIPS = {
  buy: "bought", land: "bought", claim: "bought", sell: "sold", error: "error", notification: "alert", graduation: "graduate",
  tap: "tap0", navigate: "nav", fire: "nav", open: "open", expand: "open", close: "close", collapse: "close",
} as const satisfies Record<Exclude<FeelSignalKind, "tick" | "toggle" | "follow">, SoundClip>;

/** The clip a signal plays. `turn` counts taps, so two in a row are never the same recording. */
export function clipOf(signal: FeelSignal, turn = 0): SoundClip {
  if (signal.kind === "tap") return `tap${turn % 4}` as SoundClip;
  if (signal.kind === "tick") return `tap${Math.max(0, signal.level) % 4}` as SoundClip;
  if (signal.kind === "toggle" || signal.kind === "follow") return signal.on ? "on" : "off";
  return CLIPS[signal.kind];
}

const RESULTS: ReadonlySet<FeelSignalKind> = new Set<FeelSignalKind>(["buy", "sell", "land", "claim", "error", "notification", "graduation"]);

/** Results and alerts belong to "Trades and alerts"; every other signal to "Taps and pages". */
export function isResult(signal: FeelSignal): boolean {
  return RESULTS.has(signal.kind);
}

/**
 * Anything you can click or press answers with one soft tap. `[data-feel-press]`
 * is the product's own opt-in, for a card or row whose element is none of the
 * above.
 */
export const FEEL_PRESS_SELECTOR =
  'a[href], button, [data-act], [data-bx], [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemradio"], summary, .bx-card, [data-feel-press]';

/**
 * Except these, which have a sound of their own: a switch, anything that opens
 * or closes, follow. `[data-feel-follow]` is the product's follow control (an
 * account's Follow / Following, which carries `aria-pressed`); the gate's own
 * is `[data-act="follow"]`. `[data-feel-own]` opts a control out of the press
 * tap when it plays its own cue from its handler.
 */
export const FEEL_OWN_SELECTOR = '.switch, [role="switch"], [aria-expanded], [data-act="follow"], [data-feel-follow], [data-feel-own], [data-feel-sound]';

/** Fields never answer: typing is not pressing. */
export const FEEL_FIELD_SELECTOR = "input, textarea, select";

/** The tag names a key press is ignored on. */
const FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * The slice of `Element` this module needs. Declared structurally so the rule
 * is testable without a DOM; a real `Element` satisfies it.
 */
export type FeelNode = {
  readonly tagName: string;
  readonly disabled?: boolean;
  matches(selectors: string): boolean;
  closest(selectors: string): FeelNode | null;
  getAttribute(name: string): string | null;
};

/**
 * The pressable ancestor of `target`, or null when the press should stay
 * silent: nothing pressable, a disabled control, something with its own cue, or
 * a field.
 */
export function pressableFrom(target: FeelNode | null): FeelNode | null {
  if (!target) return null;
  const hit = target.closest(FEEL_PRESS_SELECTOR);
  if (!hit || hit.disabled === true) return null;
  if (hit.closest(FEEL_OWN_SELECTOR)) return null;
  if (hit.matches(FEEL_FIELD_SELECTOR)) return null;
  return hit;
}

/** A primary-button press answers on the way down; any other button is silent. */
export function pointerPressSignal(button: number, target: FeelNode | null): FeelSignal | null {
  if (button > 0) return null;
  return pressableFrom(target) ? { kind: "tap" } : null;
}

/** Enter or Space on a pressable thing, once (not while the key repeats), and never in a field. */
export function keyPressSignal(key: string, repeat: boolean, target: FeelNode | null): FeelSignal | null {
  if (repeat || (key !== "Enter" && key !== " ")) return null;
  if (target && FIELD_TAGS.has(target.tagName)) return null;
  return pressableFrom(target) ? { kind: "tap" } : null;
}

/**
 * The cue for a control that has one of its own, read from the DOM **before**
 * the page flips it: a switch ticks up for on and down for off, a follow
 * control rises or falls, and anything with `aria-expanded` glides open or
 * shut. The Sound menu's own controls are skipped: each plays a sample of what
 * it changed.
 */
export function ownSignal(target: FeelNode | null): FeelSignal | null {
  if (!target) return null;
  if (target.closest("[data-feel-sound]")) return null;
  const toggle = target.closest('.switch, [role="switch"]');
  if (toggle) {
    return { kind: "toggle", on: toggle.getAttribute("aria-checked") !== "true" };
  }
  // Follow rises to follow and falls to unfollow, by the state it is about to take.
  const follow = target.closest("[data-feel-follow]");
  if (follow) {
    if (follow.disabled === true) return null;
    return { kind: "follow", on: follow.getAttribute("aria-pressed") !== "true" };
  }
  const expandable = target.closest("[aria-expanded]");
  if (!expandable || expandable.disabled === true) return null;
  return expandable.getAttribute("aria-expanded") === "true" ? { kind: "collapse" } : { kind: "expand" };
}
