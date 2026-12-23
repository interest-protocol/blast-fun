/**
 * Gives the mouse the theme's own colour. A cursor picture cannot read a CSS colour, so this writes the
 * page root's `--pink` over the three pinks of cursor-images.gen.css. Blast Original wears the pictures as
 * they are. Self-contained on purpose: the page also runs it inline, before the first paint.
 */
export function tintCursors(root: HTMLElement): void {
  const cursors = ["arrow", "hand", "pressed", "buy", "text", "grab", "grabbing", "blocked", "busy"].map((name) => "--blast-cursor-" + name);
  for (const cursor of cursors) root.style.removeProperty(cursor);
  if (root.getAttribute("data-applied-palette") === "blast") return;
  const theme = getComputedStyle(root);
  const colour = theme.getPropertyValue("--pink").trim();
  if (!/^#[0-9a-f]{6}$/i.test(colour)) return;
  const toward = (end: number, share: number) => "%23" + [1, 3, 5].map((at) => {
    const channel = parseInt(colour.slice(at, at + 2), 16);
    return Math.round(channel + (end - channel) * share).toString(16).padStart(2, "0");
  }).join("");
  const main = colour.replace("#", "%23");
  const lit = toward(255, 0.27);
  const deep = toward(0, 0.08);
  const pictures = cursors.map((cursor) => theme.getPropertyValue(cursor));
  pictures.forEach((picture, index) => {
    // None where there is no mouse.
    if (!picture) return;
    root.style.setProperty(cursors[index]!, picture.replaceAll("%23ff4c98", main).replaceAll("%23ff7db5", lit).replaceAll("%23ff2f86", deep));
  });
}

/** Runs right after the boot script has put the palette on the page root. */
export const CURSOR_TINT_SCRIPT = `(${tintCursors.toString()})(document.currentScript.parentElement);`;
