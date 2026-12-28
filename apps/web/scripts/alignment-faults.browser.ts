// Runs inside a page, after `layout-faults.browser.ts`: `alignmentFaults()` in `layout-faults.ts` sends both texts there.
//
// Whether what stands under each other starts and ends on one line, and whether equal things stand equally far apart. It
// knows no component. A step of more than a few pixels is a layout; one of 2 to 12 px is a slip nobody meant.
import { isRead, nameOf, parentsOf, shown } from "./layout-faults.browser.ts";

type Block = Readonly<{ node: HTMLElement; left: number; right: number | null }>;

/** Two things this far apart, or less, are meant to be on one line. */
const SLIP = 12;
/** Half a pixel of rounding on each side. */
const EVEN = 1;
const isSlip = (step: number) => Math.abs(step) > EVEN && Math.abs(step) <= SLIP;

const isClear = (color: string) => color === "transparent" || /^rgba\(.*, 0\)$/.test(color) || / \/ 0\)$/.test(color);

/** A box a reader sees against what is behind it: a fill of the page's own color shows nobody an edge. */
function standsOut(node: Element): boolean {
  const { backgroundColor, backgroundImage, borderLeftStyle, borderLeftWidth, boxShadow } = getComputedStyle(node);
  if (backgroundImage !== "none" || boxShadow !== "none" || (borderLeftStyle !== "none" && parseFloat(borderLeftWidth) > 0)) return true;
  if (isClear(backgroundColor)) return false;
  const behind = parentsOf(node).map((parent) => getComputedStyle(parent).backgroundColor).find((color) => !isClear(color));
  return backgroundColor !== (behind ?? "rgb(255, 255, 255)");
}

const inFlow = (node: Element) => !/^(fixed|absolute)$/.test(getComputedStyle(node).position);
/** The parts of a box a reader sees, each in its place on the page. */
const partsOf = (node: Element) => ([...node.children] as HTMLElement[]).flatMap((part): HTMLElement[] =>
  getComputedStyle(part).display === "contents" ? partsOf(part) : inFlow(part) && isRead(part) && part.getBoundingClientRect().height > 1 ? [part] : []);

/** Where a reader sees a block start and end. Words end where they end, so only a box or a picture has a right line. */
function edgesOf(node: HTMLElement): Omit<Block, "node"> | null {
  const box = node.getBoundingClientRect();
  if (node.matches("img, svg, canvas, video, input, textarea, select") || standsOut(node)) return { left: box.left, right: box.right };
  const lefts: number[] = [];
  const rights: number[] = [];
  for (const part of node.childNodes) {
    if (part instanceof Text && part.data.trim()) {
      const range = document.createRange();
      range.selectNodeContents(part);
      const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
      if (lines.length && getComputedStyle(node).textAlign !== "center") lefts.push(Math.min(...lines.map(({ left }) => left)));
    } else if (part instanceof Element && shown(part) && inFlow(part)) {
      const edges = edgesOf(part as HTMLElement);
      if (edges) lefts.push(edges.left);
      if (edges?.right != null) rights.push(edges.right);
    }
  }
  // What a list slides past its edge ends nowhere.
  const slides = node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX);
  return lefts.length ? { left: Math.min(...lefts), right: slides || !rights.length ? null : Math.max(...rights) } : null;
}

const isStack = (parts: readonly Element[]) => parts.every((part, at) =>
  !at || part.getBoundingClientRect().top >= parts[at - 1]!.getBoundingClientRect().bottom - 1);

/** The blocks of a page from top to bottom: a box a reader sees, or a row of things side by side. */
function blocksOf(node: HTMLElement): Block[] {
  const { left, right } = node.getBoundingClientRect();
  const isWholeWidth = left <= 1 && right >= document.documentElement.clientWidth - 1;
  const parts = partsOf(node);
  if ((isWholeWidth || !standsOut(node)) && parts.length && isStack(parts)) return parts.flatMap(blocksOf);
  const edges = edgesOf(node);
  return edges ? [{ node, ...edges }] : [];
}

/** The line most blocks stand on; of two equally common ones, the upper block's. */
function lineOf(places: readonly number[]): number | undefined {
  const near = (place: number) => places.filter((other) => Math.abs(other - place) <= EVEN).length;
  return places.toSorted((a, b) => near(b) - near(a))[0];
}

/** Blocks of a page that start or end a little beside the others. */
function unevenLines(): string[] {
  const main = document.querySelector<HTMLElement>("main") ?? document.body;
  const blocks = blocksOf(main);
  const start = lineOf(blocks.map(({ left }) => left));
  const end = lineOf(blocks.flatMap(({ right }) => right ?? []));
  return blocks.flatMap(({ node, left, right }) => {
    const sides = [...(start !== undefined && isSlip(left - start) ? ["left"] : []), ...(end !== undefined && right !== null && isSlip(right - end) ? ["right"] : [])];
    return sides.length ? [`edges do not line up: ${nameOf(node)} on the ${sides.join(" and ")}`] : [];
  });
}

const kindOf = (node: Element) => `${node.localName}.${node.classList[0] ?? ""}`;

/** Equal things in a row or a stack, one of them nearer to its neighbor than the rest. */
function unevenGaps(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    if (node.children.length < 3 || node.closest("svg") || !isRead(node)) return [];
    const parts = partsOf(node);
    if (parts.length < 3 || parts.some((part) => kindOf(part) !== kindOf(parts[0]!) || getComputedStyle(part).display === "inline")) return [];
    const boxes = parts.map((part) => part.getBoundingClientRect());
    const gaps = (from: "bottom" | "right", to: "top" | "left") => boxes.slice(1).map((box, at) => box[to] - boxes[at]![from]);
    const [down, across] = [gaps("bottom", "top"), gaps("right", "left")];
    const steps = [down, across].find((each) => each.every((gap) => gap >= -1));
    return steps && isSlip(Math.max(...steps) - Math.min(...steps)) ? [`gaps are not equal: between the parts of ${nameOf(node)}`] : [];
  });
}

const ROWS = "a[href], li, tr, [role=row], [role=option], [role=button], button";

/** A picture that fills the height of its row, with another space before it than above and under it. */
function unevenPictures(): string[] {
  return [...document.querySelectorAll<HTMLImageElement>("img")].flatMap((picture) => {
    const row = picture.closest<HTMLElement>(ROWS);
    const box = picture.getBoundingClientRect();
    if (!row || !isRead(row) || !shown(picture) || box.width < 32 || Math.abs(box.width - box.height) > EVEN) return [];
    const frame = row.getBoundingClientRect();
    // A ring around the picture is part of it: only a bare one is measured.
    const isRinged = [...picture.parentElement!.parentElement!.querySelectorAll("svg")].some((ring) => ring.getBoundingClientRect().width > box.width);
    const [before, over, under] = [box.left - frame.left, box.top - frame.top, frame.bottom - box.bottom];
    // A row on the page itself starts on the page's line, and a card's picture may have words under it.
    if (isRinged || before <= EVEN || over < 0 || under < 0 || over + under > box.height) return [];
    return isSlip(before - over) || isSlip(under - over) ? [`gaps are not equal: around the picture of ${nameOf(row)}`] : [];
  });
}

export function alignmentFaults(): string[] {
  return [...new Set([...unevenLines(), ...unevenGaps(), ...unevenPictures()])];
}
