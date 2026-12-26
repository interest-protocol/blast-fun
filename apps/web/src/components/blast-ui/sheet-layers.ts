/**
 * The page's modal sheets as one stack, in the order they opened (OA-31).
 * Every sheet — the shared `Sheet`, the settings page's link-a-wallet
 * sheet and a kit window that stands over others (`onTop`) — opens, closes
 * and leaves through here, so that with two on the page at once (one still
 * closing as the next opens, or sign-in over a sale):
 *
 * - the newest is drawn on top and is the one Escape and Tab belong to; a
 *   closing sheet keeps its place in the stack but is no longer a layer;
 * - the page stays scroll-locked while any sheet is open;
 * - a sheet that has finished closing hands focus back only when no sheet
 *   opened after it is still open, and to the first of its return targets
 *   still in the page and not in a closing sheet: the control that opened
 *   it, else whatever opened the sheet that control sat in (Commit →
 *   Deposit: the Deposit button leaves with the commit sheet).
 */

/** `Sheet.module.css`'s scrim; the toasts (90) stay above every sheet. */
const BASE_Z = 80;
const TOP_Z = 89;

export type SheetLayer = Readonly<{
  scrim: HTMLElement;
  /** A kit window's own dimming, which is no parent of its sheet: drawn right under it. */
  backdrop?: HTMLElement;
  sheet: HTMLElement;
  /** Where focus goes back, first choice first. */
  returns: readonly HTMLElement[];
}>;

type Entry = SheetLayer & { open: boolean };

const stack: Entry[] = [];

let afterwards: (() => void) | null = null;

/** Whether a shared `Sheet` is on the page, one that is closing too. A kit window is drawn beneath those. */
const sheetShown = () => stack.some((entry) => !entry.backdrop);

/**
 * Opens a kit window once the sheet that asked for it has closed and handed focus back, or at once with no sheet: over
 * one it could not be seen, and the sheet's end would take the focus out of it. The sheet's own code closes it. A sheet
 * that opens meanwhile, or is dragged back open, calls it off.
 */
export function afterSheets(open: () => void): void {
  if (sheetShown()) afterwards = open;
  else open();
}

function restack(): void {
  const top = stack.findLastIndex((entry) => entry.open);
  stack.forEach((entry, index) => {
    entry.scrim.style.zIndex = String(Math.min(BASE_Z + index, TOP_Z));
    if (entry.backdrop) entry.backdrop.style.zIndex = entry.scrim.style.zIndex;
    entry.sheet.toggleAttribute("inert", entry.open && index < top);
  });
}

/**
 * For the sheets only, as a mark `blast-ui.css` holds the page by: a kit window (Base UI) holds it with the body's own
 * style and puts back what it found there, so in one shared style the first of the two to close would free the page
 * under the other.
 */
function lockScroll(): void {
  document.body.toggleAttribute("data-sheet-open", stack.some((entry) => entry.open && !entry.backdrop));
}

/** Where focus goes back when a sheet opening now closes: the focused control, then its own sheet's targets. */
export function sheetReturnTargets(): readonly HTMLElement[] {
  const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (from === null) return [];
  const owner = stack.find((entry) => entry.sheet.contains(from));
  return [from, ...(owner?.returns ?? [])];
}

/** A sheet opens, or is caught while closing: it goes on top, and the page locks. */
export function openSheetLayer(layer: SheetLayer): void {
  const index = stack.findIndex((entry) => entry.sheet === layer.sheet);
  if (index >= 0) stack.splice(index, 1);
  stack.push({ ...layer, open: true });
  if (!layer.backdrop) afterwards = null;
  restack();
  lockScroll();
}

/** A sheet starts to close: it stops being a layer at once, and stays drawn where it was until it is gone. */
export function closeSheetLayer(sheet: HTMLElement): void {
  const entry = stack.find((candidate) => candidate.sheet === sheet);
  if (!entry) return;
  entry.open = false;
  restack();
}

/**
 * A sheet is gone (its closing motion ended, or it left the page): the page
 * unlocks once no sheet is open. Answers where focus goes back, or null
 * while a sheet opened after it is still open.
 */
export function removeSheetLayer(sheet: HTMLElement): HTMLElement | null {
  const index = stack.findIndex((entry) => entry.sheet === sheet);
  if (index < 0) return null;
  const [entry] = stack.splice(index, 1);
  restack();
  lockScroll();
  if (afterwards && !sheetShown()) {
    // After the sheet's own end, which still moves the focus.
    const open = afterwards;
    afterwards = null;
    queueMicrotask(() => { if (!sheetShown()) open(); });
  }
  if (stack.slice(index).some((above) => above.open)) return null;
  return entry!.returns.find((element) => element.isConnected && !stack.some((other) => !other.open && other.sheet.contains(element))) ?? null;
}

/** Whether this sheet is the newest open one: Escape and Tab are its. */
export function isTopSheet(sheet: HTMLElement): boolean {
  return stack.findLast((entry) => entry.open)?.sheet === sheet;
}

/** Privy's Headless UI dialog is portaled above Blast sheets and handles its own keys. */
export function privyDialogOwnsKey(event: Event): boolean {
  return event.composedPath().some((node) => node instanceof HTMLElement && node.id === "privy-dialog")
    || document.querySelector('#privy-dialog[aria-modal="true"]') !== null;
}
