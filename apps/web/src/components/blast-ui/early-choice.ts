type Waiting = { blastEarlyChoice?: Element | null; blastEarlyKey?: KeyboardEvent | null };

/**
 * The server paints a page's tabs, switches and menu bar ready, a second or more before React runs them, and React
 * keeps no click or key for later. This remembers the last one pressed. Any touch, press, scroll or key after it lets
 * it go, so the page never changes under someone who moved on.
 */
export function keepEarlyChoice(window: Window & Waiting) {
  window.addEventListener("click", (event) => {
    window.blastEarlyChoice = (event.target as Element).closest?.('[role="tab"],[role="radio"],[data-early-press]');
  }, true);
  for (const next of ["pointerdown", "wheel", "keydown"] as const) {
    window.addEventListener(next, (event) => {
      window.blastEarlyChoice = null;
      window.blastEarlyKey = event.type === "keydown" ? event as KeyboardEvent : null;
    }, { capture: true, passive: true });
  }
}

/** Inline, because a press can come before any of the page's files. */
export const EARLY_CHOICE_SCRIPT = `(${keepEarlyChoice.toString()})(window);`;

/** A press or key older than this is not opened any more: by then the person has seen nothing happen and moved on. */
export const EARLY_PRESS_MS = 15_000;

/** Controls React runs already. They hear every press themselves, so a ref that attaches again presses nothing. */
const running = new WeakSet<Element>();

/**
 * The ref of every tab and switch in the kit, and of the menu bar's buttons and Home's Search (`data-early-press`): once React runs it,
 * it takes the press it missed. Only what shows something else. Never put it on a button that buys, sells or sends.
 */
export function takeEarlyChoice(choice: HTMLElement | null) {
  if (!choice || running.has(choice)) return;
  const page = window as Window & Waiting;
  running.add(choice);
  // A press can also be what makes React run the control, and then React hears that press itself.
  choice.addEventListener("click", () => { page.blastEarlyChoice = null; });
  if (page.blastEarlyChoice !== choice) return;
  // After the page's own effects, which may put its saved choice back first.
  setTimeout(() => {
    if (page.blastEarlyChoice !== choice) return;
    if ((choice.getAttribute("aria-selected") ?? choice.getAttribute("aria-checked")) !== "true") choice.click();
    page.blastEarlyChoice = null;
  });
}

/** The last key, for a shortcut that starts to listen now. The caller checks it as it does every other key. */
export function takeEarlyKey(): KeyboardEvent | null {
  const page = window as Window & Waiting;
  const key = page.blastEarlyKey ?? null;
  page.blastEarlyKey = null;
  return key && performance.now() - key.timeStamp < EARLY_PRESS_MS ? key : null;
}
