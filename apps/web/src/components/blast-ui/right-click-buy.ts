/** Anything on a coin's row that does something of its own. The coin's link only covers the row. cursors.css has the same list. */
export const ROW_CONTROL = 'a:not([data-coin-link]), button, input, select, textarea, summary, [role="button"], [role="menuitem"], [contenteditable], [data-trade-buttons]';
/** A list still turning under the mouse can put another coin there. */
const AFTER_WHEEL_MS = 300;

/** The ⚡ a right-click here would press, and what it says: whether it buys now, the amount and the coin. */
type Press = Readonly<{ bolt: HTMLButtonElement; says: string }>;

function pressAt(target: EventTarget | null): Press | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest("[data-right-click]");
  const bolt = row?.querySelector<HTMLButtonElement>("[data-quick-buy]");
  const control = target.closest(ROW_CONTROL);
  if (!row || !bolt || (control && row.contains(control))) return null;
  return { bolt, says: `${bolt.dataset.cursor} ${bolt.getAttribute("aria-label")}` };
}

/**
 * A right-click on a coin presses that row's own ⚡, so the amount, checks, wallet question and toast are
 * the ⚡'s, and a coin already buying does nothing. The mouse must have gone down on that same coin while its ⚡
 * said the same: a touch, the keyboard's menu key, a row that slid under the pointer, a press begun before the
 * last buy ended and an amount that changed during the press never buy.
 */
export function watchRightClickBuy(page: Document): () => void {
  const watching = new AbortController();
  const options = { capture: true, passive: true, signal: watching.signal };
  let pressed: Press | null = null;
  let wheeledAt = Number.NEGATIVE_INFINITY;
  page.addEventListener("pointerdown", (event) => {
    const rightClick = event.pointerType === "mouse" && (event.button === 2 || event.ctrlKey);
    pressed = rightClick ? pressAt(event.target) : null;
  }, options);
  page.addEventListener("keydown", () => { pressed = null; }, options);
  page.addEventListener("wheel", (event) => { wheeledAt = event.timeStamp; }, options);
  page.addEventListener("contextmenu", (event) => {
    const down = pressed;
    pressed = null;
    const up = pressAt(event.target);
    if (!down || event.shiftKey || event.defaultPrevented || up?.bolt !== down.bolt) return;
    event.preventDefault();
    if (up.says === down.says && event.timeStamp - wheeledAt >= AFTER_WHEEL_MS) up.bolt.click();
  }, { signal: watching.signal });
  return () => watching.abort();
}
