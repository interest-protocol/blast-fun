/**
 * Base UI applies its starting style before creating the height transition.
 * A quick reversal cancels the previous transition, so check the replacement
 * before scrolling. Opacity alone never changes a field's position.
 */
export function afterPanelsOpen(field: HTMLElement, reveal: () => void) {
  if (!field.isConnected || field.closest("[inert]")) return;
  const retry = () => requestAnimationFrame(() => afterPanelsOpen(field, reveal));
  if (field.closest("[data-advanced-panel][data-starting-style]")) {
    retry();
    return;
  }
  const transitions: Promise<Animation>[] = [];
  for (let box = field.closest("[data-advanced-panel]"); box; box = box.parentElement?.closest("[data-advanced-panel]") ?? null) {
    for (const animation of box.getAnimations?.() ?? []) {
      if ("transitionProperty" in animation && animation.transitionProperty === "height") transitions.push(animation.finished);
    }
  }
  if (!transitions.length) return reveal();
  // Collapse releases its measured height after transitionend. A nested
  // row can change the outer panel's natural height during that cleanup.
  void Promise.all(transitions).then(() => requestAnimationFrame(() => {
    if (field.isConnected && !field.closest("[inert]")) reveal();
  }), retry);
}

/** Keep the first field clear of the tab bar or desktop dock without centring the entire panel. */
export function revealControl(id: string) {
  requestAnimationFrame(() => {
    const panel = document.getElementById(id);
    if (!panel || panel.closest("[inert]")) return;
    const first = panel.querySelector<HTMLElement>("input:not([type=hidden]), textarea, select, button");
    if (first) afterPanelsOpen(first, () => {
      const bounds = first.getBoundingClientRect();
      if (!bounds.height) return;
      const nav = [...document.querySelectorAll("[data-shell-tabbar], [data-shell-dock]")]
        .map(bar => bar.getBoundingClientRect()).find(rect => rect.height);
      const bottom = Math.min(window.innerHeight, nav?.top ?? window.innerHeight) - 16;
      // The recipient selector and the address it edits should appear together.
      const group = panel.querySelector("[data-creator-destination]");
      // Leave room for two lines of validation below the wallet or handle.
      const end = group ? group.getBoundingClientRect().bottom + 2.5 * parseFloat(getComputedStyle(group).fontSize) : bounds.bottom;
      const top = bounds.top - 76;
      const delta = Math.min(top, Math.max(0, end - bottom));
      if (!delta) return;
      window.scrollBy({
        top: delta,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    });
  });
}

/** A phone keyboard can shrink the visible viewport without resizing the layout viewport. */
export function keepFocusedFieldVisible() {
  const viewport = window.visualViewport;
  const field = document.activeElement;
  if (!viewport || !field?.matches("[data-launch-page] :is(input,textarea,select)")) return;
  const bottom = viewport.offsetTop + viewport.height;
  const covered = field.getBoundingClientRect().bottom + 16 - bottom;
  if (covered > 0) window.scrollBy({ top: covered, behavior: "instant" });
}
