import { ABANDONED_NAVIGATION_MS } from "#web/components/blast-ui/nav.ts";

type ShowPreview = (link: HTMLAnchorElement, signal: AbortSignal) => void;
type OpenCoin = (href: string) => void;

let open: OpenCoin | undefined;
let pending: (() => void) | undefined;
let watching: AbortController | undefined;
let handoff: AbortController | undefined;
let leaving: Promise<void> | null = null;

export function initialNavigation() {
  return leaving;
}

function coinLink(event: MouseEvent) {
  if (event.button || event.defaultPrevented || event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) return;
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('[data-phone-home] [data-list-lane] a[data-early-coin][data-early-name][href^="/coin/"]');
  if (!link || link.target || link.hasAttribute("download") || link.closest('[inert],[aria-disabled="true"]')) return;
  return link;
}

// A discrete event on an unhydrated row makes React hydrate the board synchronously.
// Keep native scrolling and link activation. Only a completed tap can start a route.
export function watchFirstTap(showPreview: ShowPreview) {
  if (location.pathname !== "/" && location.pathname !== "/feed") return;
  const controller = new AbortController();
  watching = controller;
  const options = { capture: true, signal: controller.signal };
  let press: { link: HTMLAnchorElement; href: string } | undefined;
  window.addEventListener("pointerdown", event => {
    press = undefined;
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    const link = coinLink(event);
    // After any scroll, let the hydrated list record the exact return position.
    if (!link || window.scrollY || window.scrollX) return;
    press = { link, href: link.getAttribute("href")! };
    event.stopPropagation();
  }, options);
  for (const type of ["touchstart", "touchend", "pointerup", "mousedown", "mouseup"]) {
    window.addEventListener(type, event => {
      if (press && event.target instanceof Node && press.link.contains(event.target)) event.stopPropagation();
    }, { ...options, passive: true });
  }
  for (const type of ["pointercancel", "touchcancel", "contextmenu"]) {
    window.addEventListener(type, () => { press = undefined; }, options);
  }
  window.addEventListener("click", event => {
    const target = press;
    press = undefined;
    if (!target || !event.cancelable || !event.detail || coinLink(event) !== target.link) return;
    if (target.link.getAttribute("href") !== target.href) return;
    event.preventDefault();
    event.stopPropagation();
    endFirstTap();
    if (document.activeElement === target.link) target.link.blur();
    const signal = queueCoin(target.href);
    // Render in the click task. Loading the preview after the click can leave
    // it waiting behind the hydration work this tap just bypassed.
    showPreview(target.link, signal);
  }, options);
  window.addEventListener("scroll", endFirstTap, { ...options, passive: true });
  window.addEventListener("pagehide", endFirstTap, options);
  window.addEventListener("popstate", endFirstTap, options);
  const expiry = window.setTimeout(endFirstTap, 8000);
  controller.signal.addEventListener("abort", () => window.clearTimeout(expiry));
}

export function endFirstTap() {
  watching?.abort();
  watching = undefined;
  leaving = null;
}

// The public router may mount after the click. Keep the server-rendered board
// in place during that transition, but release it on new input, Back or failure.
function queueCoin(href: string) {
  const start = location.href;
  const controller = new AbortController();
  handoff = controller;
  const { signal } = controller;
  const cancel = () => controller.abort();
  // React must see the same promise when it retries suspended hydration.
  // Leave the resolved promise available until the phone has committed.
  leaving = new Promise<void>(resolve => signal.addEventListener("abort", () => resolve()));
  for (const type of ["pointerdown", "keydown", "popstate", "pagehide"]) {
    window.addEventListener(type, cancel, { capture: true, signal });
  }
  // A slow CPU can take several seconds to mount the shell after the click.
  // Never start a second navigation once the router has claimed this tap.
  const fallback = window.setTimeout(() => {
    cancel();
    if (location.href === start) location.assign(href);
  }, 6000);
  // A claimed route keeps the board paused until commit, input or the
  // same abandonment deadline as ordinary route feedback.
  const release = window.setTimeout(cancel, ABANDONED_NAVIGATION_MS);
  signal.addEventListener("abort", () => {
    window.clearTimeout(fallback);
    window.clearTimeout(release);
    handoff = undefined;
    pending = undefined;
  });
  pending = () => {
    if (location.href !== start) return cancel();
    if (!open) return;
    window.clearTimeout(fallback);
    pending = undefined;
    open(href);
  };
  pending();
  return signal;
}

export function finishFirstNavigation() {
  handoff?.abort();
}

export function connectFirstTap(navigate: OpenCoin) {
  open = navigate;
  if (pending) queueMicrotask(() => pending?.());
  return () => { open = undefined; };
}
