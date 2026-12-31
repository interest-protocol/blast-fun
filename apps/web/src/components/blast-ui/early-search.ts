declare global {
  interface Window { __blastEarlySearch?: () => boolean }
}

/**
 * Remembers a press on Search that lands before the page's code has arrived: until then nothing else hears it and
 * the press would open nothing. A later press on anything else forgets it. Self-contained on purpose: the page runs
 * it inline, ahead of the buttons.
 */
export function hearEarlySearch(view: Window): void {
  if (view.__blastEarlySearch) return;
  let pressed = false;
  const hear = (event: Event) => { pressed = !!(event.target as Element).closest("[data-opens-search]"); };
  view.addEventListener("click", hear, true);
  view.__blastEarlySearch = () => {
    view.removeEventListener("click", hear, true);
    const early = pressed;
    pressed = false;
    return early;
  };
}

export const EARLY_SEARCH_SCRIPT = `(${hearEarlySearch.toString()})(window);`;

/** Whether Search was pressed before it could open. It answers once, and from then on Search hears its own presses. */
export const takeEarlySearch = (): boolean => window.__blastEarlySearch?.() ?? false;
