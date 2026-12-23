/** On a coin's row: what its ⚡ does. `buy` sends a buy, `open` opens a presale's sheet. A row with no ⚡ has none. */
export type RightClickRow = "buy" | "open";

export function rightClickRow(quickBuy: Readonly<{ signs?: boolean }> | null | undefined): RightClickRow | undefined {
  if (!quickBuy) return undefined;
  return quickBuy.signs ? "buy" : "open";
}

const ROW = "[data-right-click]";
/** Anything that already does something of its own under the pointer. */
const CONTROL = "a, button, input, select, textarea, summary, [role=\"button\"], [role=\"menuitem\"], [contenteditable]";
/** A list still turning under the mouse can put another coin there. */
const AFTER_WHEEL_MS = 300;

function rowOf(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest(ROW);
  // The coin's own link covers its row; every other link and button keeps the browser's menu.
  const control = target.closest(CONTROL);
  if (row && control && row.contains(control) && !control.matches("[data-coin-link]")) return null;
  return row;
}

/**
 * A right-click on a coin presses that row's own ⚡, so the amount, checks, wallet question and toast are
 * the ⚡'s, and a coin already buying does nothing. The mouse must have gone down on that same coin:
 * a touch, the keyboard's menu key and a row that slid under the pointer never buy.
 */
export function watchRightClickBuy(page: Document): () => void {
  const watching = new AbortController();
  const options = { capture: true, passive: true, signal: watching.signal };
  let pressed: Element | null = null;
  let wheeledAt = Number.NEGATIVE_INFINITY;
  page.addEventListener("pointerdown", (event) => {
    const rightClick = event.pointerType === "mouse" && (event.button === 2 || event.ctrlKey);
    pressed = rightClick ? rowOf(event.target) : null;
  }, options);
  page.addEventListener("keydown", () => { pressed = null; }, options);
  page.addEventListener("wheel", (event) => { wheeledAt = event.timeStamp; }, options);
  page.addEventListener("contextmenu", (event) => {
    const row = pressed;
    pressed = null;
    if (!row || event.shiftKey || event.defaultPrevented || rowOf(event.target) !== row) return;
    const bolt = row.querySelector<HTMLButtonElement>("[data-quick-buy]");
    if (!bolt) return;
    event.preventDefault();
    if (event.timeStamp - wheeledAt >= AFTER_WHEEL_MS) bolt.click();
  }, { signal: watching.signal });
  return () => watching.abort();
}
