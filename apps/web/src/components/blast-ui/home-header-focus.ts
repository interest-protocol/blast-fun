/** The board's control that matches one of the fallback's: the same name, or Launch. */
function matching(held: HTMLElement, board: HTMLElement): HTMLElement | null {
  const name = held.getAttribute("aria-label");
  const selector = held.hasAttribute("data-header-launch")
    ? "[data-header-launch]"
    : name ? '[aria-label="' + CSS.escape(name) + '"]' : null;
  return selector ? board.querySelector<HTMLElement>(selector) : null;
}

/**
 * Home's fallback header leaves in parts: on a phone its top bar goes when the board's arrives, its tabs when the list
 * has. Returned is a step to run after each change of the page: once the fallback's focused control is gone, focus
 * moves to the board's matching one, also when that one arrives a little later.
 */
export function homeHeaderFocus(fallback: HTMLElement, boards: () => readonly HTMLElement[]): () => void {
  let held: HTMLElement | null = null;
  return () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && fallback.contains(active)) held = active;
    // A browser drops focus to the page when its element goes. Anything else is the reader's own move.
    else if (active !== document.body) held = null;
    const gone = held;
    if (!gone || gone.getClientRects().length) return;
    const next = boards().map((board) => matching(gone, board)).find((control) => control?.getClientRects().length);
    if (!next) return;
    held = null;
    next.focus({ preventScroll: true });
  };
}
