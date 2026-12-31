/** Less than this between a new amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;

let changedAt = -Infinity;
let pressedAt: number | null = null;
/** What is held down and buys when it is let go: fingers and mouse buttons by their pointer, and the space bar. */
const held = new Set<number | "space">();
/** The trader changed the preset while something was held: letting go is a press for the one before. */
let changedWhileHeld = false;

/** The ⚡ preset on screen changed without this tab's trader doing it: another tab's choice, or the stored one after a page that came without it. */
export function presetReplaced(): void {
  changedAt = performance.now();
}

/** The trader changed the ⚡ preset here. */
export function presetChosen(): void {
  if (held.size > 0) changedWhileHeld = true;
}

/** Notes when each press begins, and what is still held. Returning to a tab by pressing a Buy brings the other tab's amount first, then the press. */
export function watchPresses(): () => void {
  const stops: (() => void)[] = [];
  const listen = <Type extends keyof WindowEventMap>(type: Type, note: (event: WindowEventMap[Type]) => void) => {
    window.addEventListener(type, note, true);
    stops.push(() => window.removeEventListener(type, note, true));
  };
  // A key or a second finger during a press doesn't begin another one.
  const began = () => {
    if (held.size > 0) return;
    pressedAt = performance.now();
    changedWhileHeld = false;
  };
  const letGo = (event: PointerEvent) => held.delete(event.pointerId);
  listen("pointerdown", (event) => {
    // A mouse has one id, so its last press is over, even one let go where the page couldn't see it.
    held.delete(event.pointerId);
    began();
    held.add(event.pointerId);
  });
  listen("pointerup", letGo);
  listen("pointercancel", letGo);
  listen("keydown", (event) => {
    if (event.repeat) return;
    began();
    if (event.key === " ") held.add("space");
  });
  listen("keyup", (event) => {
    if (event.key === " ") held.delete("space");
  });
  listen("blur", (event) => {
    if (event.target === window) held.clear();
  });
  return () => {
    for (const stop of stops) stop();
    held.clear();
  };
}

/** Whether the press being answered began before its trader could read the amount it would spend. */
export function pressedForOldPreset(): boolean {
  // Assistive tools click without a press before it.
  const began = pressedAt ?? performance.now();
  const old = changedWhileHeld || began - changedAt < READ_MS;
  pressedAt = null;
  changedWhileHeld = false;
  return old;
}
