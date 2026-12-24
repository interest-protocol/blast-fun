/**
 * A modal owns attention until its portal leaves, including its exit. Mark
 * siblings along the path to the page root, never an ancestor of the popup.
 * Toasts and the mouse's light belong to the page and the dialog alike.
 * This also works for an inline native dialog and a sheet inside another sheet.
 * Each layer releases only its own hold, in either order during a handoff.
 */
const holds = new Map<Element, number>();
const background = "data-modal-background";
export const modalFocusChange = "blast-modal-focus";

export function modalOpen(): boolean {
  return holds.size > 0;
}

export function behindModal(element: Element): boolean {
  return modalOpen() && !!element.closest("[data-modal-background]");
}

// Settle one-shot feedback, including already running Web Animations. CSS
// suspends loops and playback clocks at their current position instead.
function settle(animation: Animation) {
  const effect = animation.effect as KeyframeEffect | null;
  if (!effect?.target || effect.getComputedTiming().endTime === Infinity || effect.target.hasAttribute("data-playback-clock")) return;
  if (animation.playbackRate && animation.playState !== "finished") animation.finish();
}

function settleBackground() {
  for (const animation of document.getAnimations?.() ?? []) {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    if (target && behindModal(target)) settle(animation);
  }
}

function onStart(event: Event) {
  if (event.target instanceof Element) event.target.getAnimations?.().forEach(settle);
}

function hold(element: Element) {
  const count = holds.get(element) ?? 0;
  holds.set(element, count + 1);
  if (count) return;
  element.setAttribute(background, "");
  element.addEventListener("animationstart", onStart, true);
}

function release(element: Element) {
  const count = holds.get(element)!;
  if (count > 1) {
    holds.set(element, count - 1);
    return;
  }
  holds.delete(element);
  element.removeEventListener("animationstart", onStart, true);
  element.removeAttribute(background);
}

/** What sits beside a modal and holds nothing to reach. */
const NOT_CONTENT = ["script", "style", "link", "[data-sonner-toaster]", "[data-cursor-glow]"].join();

/** React ref for a mounted modal portal, or call directly after showModal(). */
export function focusModal(layer: HTMLElement | null) {
  if (!layer) return;
  const root = layer.closest("[data-blast-ui], [data-launchpad-theme]") ?? document.body;
  const covered: Element[] = [];
  for (let node = layer; node !== root && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && !sibling.matches(NOT_CONTENT)) covered.push(sibling);
    }
  }
  covered.forEach(hold);
  settleBackground();
  document.dispatchEvent(new window.Event(modalFocusChange));
  return () => {
    // A row added with a staggered delay never reached animationstart while
    // paused. Finish it now so closing the dialog cannot replay the arrival.
    settleBackground();
    covered.forEach(release);
    document.dispatchEvent(new window.Event(modalFocusChange));
  };
}
