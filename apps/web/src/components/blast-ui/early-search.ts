declare global {
  interface Window { __blastEarlySearch?: () => boolean }
}

/**
 * Remembers a press on Search that lands before the page's code has arrived: until then nothing else hears it and
 * the press would open nothing. Whatever the visitor does next forgets it, and so do five seconds: a window that opens
 * later than that takes the focus from something else. Self-contained on purpose: the page runs it inline, ahead of
 * the buttons.
 */
export function hearEarlySearch(view: Window): void {
  if (view.__blastEarlySearch) return;
  let pressedAt = -Infinity;
  const hear = (event: Event) => {
    pressedAt = event.type === "click" && (event.target as Element).closest("[data-opens-search]") ? Date.now() : -Infinity;
  };
  const heard = ["click", "keydown", "popstate"];
  for (const type of heard) view.addEventListener(type, hear, true);
  view.__blastEarlySearch = () => {
    for (const type of heard) view.removeEventListener(type, hear, true);
    const early = Date.now() - pressedAt < 5_000;
    pressedAt = -Infinity;
    return early;
  };
}

export const EARLY_SEARCH_SCRIPT = `(${hearEarlySearch.toString()})(window);`;

/** Whether Search was pressed before it could open. It answers once, and from then on Search hears its own presses. */
export const takeEarlySearch = (): boolean => window.__blastEarlySearch?.() ?? false;
