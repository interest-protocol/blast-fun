/**
 * Every figure with a digit inside a `[data-seed]` container that an old shared copy would still paint: the hold in
 * globals.css hides only `.num`, progress bars and `[data-seed-num]`. Screen-reader-only and hidden text is not
 * painted. `allow` names text, and `skip` elements, that are not a seeded read (names, configuration, clocks).
 */
const HELD = '.num, progress, [role="progressbar"], [data-seed-num], .sr, [hidden]';

export function unheldSeedFigures(root: ParentNode, allow: RegExp = /$^/, skip?: string): string[] {
  const notSeeded = skip ? `${HELD}, ${skip}` : HELD;
  const unheld: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node.textContent?.trim() ?? "";
      if (/\d/.test(text) && !allow.test(text) && !node.parentElement?.closest(notSeeded)) unheld.push(text);
      return;
    }
    node.childNodes.forEach(walk);
  };
  root.querySelectorAll("[data-seed]").forEach(walk);
  return unheld;
}
