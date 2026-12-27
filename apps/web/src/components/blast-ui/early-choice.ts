type Waiting = { blastEarlyChoice?: Element | null };

/**
 * The server paints a page's tabs and switches ready, a second or more before React runs them, and React keeps no
 * click for later. This remembers the last one pressed. Any other press, or a key, lets it go.
 */
export function keepEarlyChoice(window: Window & Waiting) {
  window.addEventListener("click", (event) => {
    window.blastEarlyChoice = (event.target as Element).closest?.('[role="tab"],[role="radio"]');
  }, true);
  window.addEventListener("keydown", () => { window.blastEarlyChoice = null; }, true);
}

/** Inline, because a press can come before any of the page's files. */
export const EARLY_CHOICE_SCRIPT = `(${keepEarlyChoice.toString()})(window);`;

/**
 * The ref of every tab and switch in the kit: once React runs it, it takes the press it missed. Only a choice, which
 * shows something else and can be pressed twice without harm. Never put it on a button that buys, sells or sends.
 */
export function takeEarlyChoice(choice: HTMLElement | null) {
  const page = window as Window & Waiting;
  if (!choice || page.blastEarlyChoice !== choice) return;
  // After the page's own effects, which may put its saved choice back first.
  setTimeout(() => {
    if (page.blastEarlyChoice !== choice) return;
    if ((choice.getAttribute("aria-selected") ?? choice.getAttribute("aria-checked")) !== "true") choice.click();
    // Last, because the press above is heard too.
    page.blastEarlyChoice = null;
  });
}
