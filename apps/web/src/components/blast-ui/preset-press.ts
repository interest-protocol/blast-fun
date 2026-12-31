/** Less than this between a new amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;

let changedAt = -Infinity;
let pressedAt: number | null = null;

/** The ⚡ preset on screen changed without this tab's trader doing it: another tab's choice, or the stored one after a page that came without it. */
export function presetReplaced(): void {
  changedAt = performance.now();
}

/** Notes when each press begins. Returning to a tab by pressing a Buy brings the other tab's amount first, then the press. */
export function watchPresses(): () => void {
  const note = (event: Event) => {
    if (!(event as KeyboardEvent).repeat) pressedAt = performance.now();
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("keydown", note, true);
  return () => {
    window.removeEventListener("pointerdown", note, true);
    window.removeEventListener("keydown", note, true);
  };
}

/** Whether the press being answered began before its trader could read the amount it would spend. */
export function pressedForOldPreset(): boolean {
  // Assistive tools click without a press before it.
  const began = pressedAt ?? performance.now();
  pressedAt = null;
  return began - changedAt < READ_MS;
}
