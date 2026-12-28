type Waiting = { blastEarlyChoice?: Element | null; blastEarlyKey?: KeyboardEvent | null; /** When the press came, and on which page. */ blastEarlyAt?: number; blastEarlyPath?: string };

/**
 * The server paints a page's tabs, switches and menu bar ready, a second or more before React runs them, and React
 * keeps no click or key for later. This remembers the last one pressed. Any touch, press, scroll or key after it lets
 * it go, and so does another browser tab, so the page never changes under someone who moved on.
 */
export function keepEarlyChoice(window: Window & Waiting) {
  const mark = (event: Event) => {
    window.blastEarlyAt = event.timeStamp;
    window.blastEarlyPath = window.location.pathname;
  };
  window.addEventListener("click", (event) => {
    window.blastEarlyChoice = (event.target as Element).closest?.('[role="tab"],[role="radio"],[data-early-press]');
    window.blastEarlyKey = null;
    mark(event);
  }, true);
  window.document.addEventListener("visibilitychange", () => { window.blastEarlyChoice = window.blastEarlyKey = null; });
  for (const next of ["pointerdown", "wheel", "keydown"] as const) {
    window.addEventListener(next, (event) => {
      // A key held down is still the one press.
      if ((event as KeyboardEvent).repeat) return;
      window.blastEarlyChoice = null;
      window.blastEarlyKey = event.type === "keydown" ? event as KeyboardEvent : null;
      mark(event);
    }, { capture: true, passive: true });
  }
}

/** Inline, because a press can come before any of the page's files. */
export const EARLY_CHOICE_SCRIPT = `(${keepEarlyChoice.toString()})(window);`;

/** A press or key older than this is not opened any more: by then the person has seen nothing happen and moved on. */
export const EARLY_PRESS_MS = 15_000;

const stillMeant = (page: Window & Waiting) =>
  performance.now() - (page.blastEarlyAt ?? 0) < EARLY_PRESS_MS && page.blastEarlyPath === page.location.pathname;

const nameOf = (control: Element) => control.getAttribute("aria-label") ?? control.textContent;

/** Whether this control is the pressed one, or took its place: a phone's bar is drawn anew once its width is known. */
function wasPressed(control: HTMLElement, pressed: Element | null | undefined): boolean {
  if (pressed === control) return true;
  return !!pressed && !pressed.isConnected && pressed.hasAttribute("data-early-press") && control.hasAttribute("data-early-press") && nameOf(pressed) === nameOf(control);
}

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
  if (!wasPressed(choice, page.blastEarlyChoice)) return;
  page.blastEarlyChoice = choice;
  // After the page's own effects, which may put its saved choice back first.
  setTimeout(() => {
    // Gone already: the control that takes its place gets the press.
    if (page.blastEarlyChoice !== choice || !choice.isConnected) return;
    if (stillMeant(page) && (choice.getAttribute("aria-selected") ?? choice.getAttribute("aria-checked")) !== "true") choice.click();
    page.blastEarlyChoice = null;
  });
}

/** The last key, for a shortcut that starts to listen now. The caller checks it as it does every other key. */
export function takeEarlyKey(): KeyboardEvent | null {
  const page = window as Window & Waiting;
  const key = page.blastEarlyKey ?? null;
  page.blastEarlyKey = null;
  return key && stillMeant(page) ? key : null;
}
