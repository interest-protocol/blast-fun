import { fontCss, loadFonts } from "./social-card-fonts.ts";
import { saveCard } from "./save-card.ts";

/** A frozen copy of the card as shown, carrying the PnL cards' Inter faces: an SVG image cannot use page fonts. */
export async function withCardFonts(node: SVGSVGElement): Promise<SVGSVGElement> {
  const snapshot = node.cloneNode(true) as SVGSVGElement;
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = fontCss(await loadFonts());
  snapshot.prepend(style);
  return snapshot;
}

/** Download the card as a PNG with its fonts embedded. */
export async function saveCardWithFonts(node: SVGSVGElement, name: string) {
  await saveCard(await withCardFonts(node), name);
}
