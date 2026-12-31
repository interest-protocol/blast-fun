const profile = 'button[data-header-profile], button[aria-label="Home settings"]';
const launches = '[aria-label="Home lists"] [aria-label^="Launches"]';
const home = 'a[aria-label="Home"]';
const buy = '[data-phone-home] button[aria-label*="quick buy" i]';
const signIn = "[data-header-sign-in]";
export const steps = [
  {
    title: "Choose your colors",
    text: "Open Theme in your account menu or Home settings to try a palette.",
    targets: [profile],
  },
  {
    title: "Choose your layout",
    text: "Switch between list and grid on Launches. Open Display for compact rows or charts.",
    targets: ['[role="radiogroup"][aria-label="View"]', launches, home, profile],
  },
  {
    title: "Find your coins",
    text: "On Launches, Positions shows what you hold. Following shows coins you follow, and coins people you follow bought.",
    targets: ['[aria-label="Filter launches"]', launches, home, profile],
  },
  {
    title: "Before you buy",
    text: "Buy can request a signature immediately. Check the amount, currency and slippage in Quick Buy Settings first.",
    targets: ["[data-guide-preset]", signIn, buy, profile],
  },
  {
    title: "Check your portfolio",
    text: "Once signed in, select your balance to see your holdings and how they’ve changed.",
    targets: ['[data-header-account] button[aria-label^="Portfolio"]', signIn, profile],
  },
  {
    title: "Boosted coins",
    text: "A gold megaphone on a coin’s picture means someone paid for its place on Trending, Top 10 or Launches. First place is always earned.",
    targets: ['button[aria-label^="Boosted"]'],
  },
];

// The bars that stay while the page scrolls under them.
const bars = '[data-shell-desk-header] header, .hm-lhd, .tr-hd, [data-shell-dock], [data-shell-topbar], [data-phone-home] :is([data-has-view], [data-home-filters]), [aria-label="Launch stage"], [data-shell-tabbar]';

function underBar(root: Element, node: Element, { left, right, top, bottom }: Pick<DOMRect, "left" | "right" | "top" | "bottom">) {
  return Array.from(root.querySelectorAll(bars)).some((bar) => {
    const box = bar.getBoundingClientRect();
    return !bar.contains(node) && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
  });
}

function findTarget(root: Element, selectors: string[]) {
  for (const selector of selectors) {
    for (const element of root.querySelectorAll<HTMLElement>(selector)) {
      // The phone's filter group uses display: contents. Enclose both buttons.
      const nodes = element.matches('[aria-label="Filter launches"]') ? Array.from(element.children) : [element];
      const first = nodes[0]?.getBoundingClientRect();
      const last = nodes.at(-1)?.getBoundingClientRect();
      if (!first?.width || !last?.width || first.left < 0 || last.right > innerWidth || first.top < 0 || first.bottom > innerHeight) continue;
      const place = { left: first.left, right: last.right, top: first.top, bottom: first.bottom };
      if (!underBar(root, nodes[0]!, place)) return { nodes, ...place };
    }
  }
}

function placeCard(popup: HTMLElement, target: { left: number; right: number; top: number; bottom: number }, root: Element) {
  const half = popup.offsetWidth / 2;
  // In landscape, keep the full instructions and actions beside a right-hand control.
  if (innerHeight < 500 && target.left >= popup.offsetWidth + 32) {
    popup.style.maxHeight = popup.style.top = "";
    popup.style.left = (target.left - half - 16) + "px";
    return;
  }
  const room = Math.max(target.top, innerHeight - target.bottom) - 28;
  popup.style.maxHeight = Math.max(80, Math.floor(room)) + "px";
  const height = popup.offsetHeight;
  const below = target.bottom + 16;
  const above = target.top - height - 16;
  const bar = Array.from(root.querySelectorAll("[data-shell-tabbar]"), node => node.getBoundingClientRect())
    .find(rect => rect.width > 0);
  // Keep Next under the thumb across steps, including the profile in the tab bar.
  const docked = bar ? bar.top - 16 - height : null;
  const center = docked === null ? (target.left + target.right) / 2 : innerWidth / 2;
  let y = below + height <= innerHeight - 12 ? below : above;
  if (docked !== null && docked >= 12 && (docked >= below || docked <= above)) y = docked;
  popup.style.left = Math.max(half + 16, Math.min(center, innerWidth - half - 16)) + "px";
  popup.style.top = (Math.max(12, y) + height / 2) + "px";
}

export function bindSpotlight(popup: HTMLElement, spot: HTMLElement, selectors: string[]) {
  const root = popup.closest("[data-blast-ui]") ?? document.body;
  const observer = new ResizeObserver(position);
  function position() {
    const target = findTarget(root, selectors);
    spot.hidden = !target;
    spot.parentElement!.toggleAttribute("data-empty", !target);
    if (!target) {
      popup.style.left = popup.style.top = popup.style.maxHeight = "";
      return;
    }
    target.nodes.forEach(node => observer.observe(node));
    const { left, right, top, bottom } = target;
    spot.style.left = (left - 3) + "px";
    const start = Math.max(2, top - 3);
    spot.style.top = start + "px";
    spot.style.width = (right - left + 6) + "px";
    spot.style.height = (bottom - start + 3) + "px";
    placeCard(popup, target, root);
  }
  let frame: number | undefined;
  function onScroll() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      position();
    });
  }
  position();
  observer.observe(popup);
  window.addEventListener("resize", position);
  window.addEventListener("scroll", onScroll, true);
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener("resize", position);
    window.removeEventListener("scroll", onScroll, true);
  };
}
