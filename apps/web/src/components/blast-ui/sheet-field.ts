/** What stays at a sheet's foot over the content that scrolls under it. */
const DOCK = "[data-ws-dock], [data-sheet-dock], .k-sheet > .k-actions";
/** Room kept round the field, so its focus ring shows too. */
const ROOM = 12;

const TEXT_FIELD = "input:not([type=checkbox], [type=radio], [type=range], [type=button]), textarea, [contenteditable=true]";

function scrollerOf(field: HTMLElement, layer: HTMLElement): HTMLElement | null {
  for (let node = field.parentElement; node && layer.contains(node); node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** Safari has `checkVisibility` from 17.4. */
const drawn = (node: HTMLElement) => node.checkVisibility?.() ?? node.getClientRects().length > 0;

/** The bar at the foot that comes after the field, if the sheet has one. */
function dockAfter(field: HTMLElement, layer: HTMLElement): HTMLElement | undefined {
  return [...layer.querySelectorAll<HTMLElement>(DOCK)]
    .find((dock) => drawn(dock) && Boolean(field.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING));
}

/** The room the browser itself keeps round a field it scrolls to, as it does at the first typed letter. */
function browserRoom(field: HTMLElement, scroller: HTMLElement): Readonly<{ top: number; bottom: number }> {
  const [own, around] = [getComputedStyle(field), getComputedStyle(scroller)];
  const size = (value: string) => Number.parseFloat(value) || 0;
  return {
    top: size(own.scrollMarginTop) + size(around.scrollPaddingTop),
    bottom: size(own.scrollMarginBottom) + size(around.scrollPaddingBottom),
  };
}

/** Scrolls the sheet just enough to show the whole field: under its top edge and above the bar at its foot, where typing leaves it. */
function showField(field: HTMLElement, layer: HTMLElement): void {
  const scroller = scrollerOf(field, layer);
  if (!scroller) return;
  const box = field.getBoundingClientRect();
  const edge = scroller.getBoundingClientRect();
  const foot = Math.min(edge.bottom, dockAfter(field, layer)?.getBoundingClientRect().top ?? edge.bottom);
  const room = browserRoom(field, scroller);
  const over = edge.top + Math.max(ROOM, room.top) - box.top;
  const under = box.bottom + Math.max(ROOM - foot, room.bottom - edge.bottom);
  // Where both can't be had, the field's top wins.
  if (over > 0) scroller.scrollTop -= over;
  else if (under > 0) scroller.scrollTop += Math.min(under, -over);
}

/**
 * Keeps the field in use in view while the room around it changes: on focus, when the keyboard opens (the returned
 * `show`, once the sheet has its new height), and when the bar at the foot grows. A scroll by hand is left alone.
 */
export function keepFieldInView(layer: HTMLElement): Readonly<{ show: () => void; release: () => void }> {
  const fieldInUse = () => {
    const active = layer.ownerDocument.activeElement;
    return active && layer.contains(active) && active.matches(TEXT_FIELD) ? active as HTMLElement : null;
  };
  const show = () => {
    const field = fieldInUse();
    if (field) showField(field, layer);
  };
  const grown = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(show);
  const onFocus = () => {
    grown?.disconnect();
    const field = fieldInUse();
    if (!field) return;
    show();
    const dock = dockAfter(field, layer);
    if (dock) grown?.observe(dock);
  };
  layer.addEventListener("focusin", onFocus);
  return {
    show,
    release: () => {
      grown?.disconnect();
      layer.removeEventListener("focusin", onFocus);
    },
  };
}
