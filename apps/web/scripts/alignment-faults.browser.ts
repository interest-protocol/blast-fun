// Runs inside a page, after `layout-faults.browser.ts`: `alignmentFaults()` in `layout-faults.ts` sends both texts there.
//
// Whether what stands under each other starts and ends on one line, and whether equal things stand equally far apart. It
// knows no component: `data-layout-inset` says that a part stands in from the page's line on purpose, as a row of tabs on
// the line of a card's words does. A step of more than a few pixels is a layout; one of 2 to 12 px is a slip nobody meant.
import { isRead, nameOf, parentsOf, shown, spokenOnly } from "./layout-faults.browser.ts";

type Edges = Readonly<{ left: number; right: number | null }>;
/** `isBox`: the block draws a box or a picture itself, so its own edges show. */
type Block = Edges & Readonly<{ node: HTMLElement; isBox: boolean }>;

/** Up to this far apart, two things read as one line: a ring around a picture stands 2 px outside it. */
const ON_LINE = 2.5;
/** Two things this far apart, or less, are meant to be on one line. */
const SLIP = 12;
/** Half a pixel of rounding on each side. */
const EVEN = 1;
const isSlip = (step: number, even = EVEN) => Math.abs(step) > even && Math.abs(step) <= SLIP;

const isClear = (color: string) => color === "transparent" || /^rgba\(.*, 0\)$/.test(color) || / \/ 0\)$/.test(color);

/** A box a reader sees against what is behind it: a fill of the page's own color shows nobody an edge. */
function standsOut(node: Element): boolean {
  const { backgroundColor, backgroundImage, borderLeftStyle, borderLeftWidth, boxShadow } = getComputedStyle(node);
  const isShadowed = (boxShadow.match(/(rgba?|color)\([^)]*\)/g) ?? []).some((color) => !isClear(color));
  if (backgroundImage !== "none" || isShadowed || (borderLeftStyle !== "none" && parseFloat(borderLeftWidth) > 0)) return true;
  if (isClear(backgroundColor)) return false;
  const behind = parentsOf(node).map((parent) => getComputedStyle(parent).backgroundColor).find((color) => !isClear(color));
  return backgroundColor !== (behind ?? "rgb(255, 255, 255)");
}

const inFlow = (node: Element) => !/^(fixed|absolute)$/.test(getComputedStyle(node).position);
/** The parts of a box a reader sees, each in its place on the page. A picture counts, though nobody reads it aloud. */
const partsOf = (node: Element) => ([...node.children] as HTMLElement[]).flatMap((part): HTMLElement[] =>
  getComputedStyle(part).display === "contents" ? partsOf(part) : inFlow(part) && shown(part) && !spokenOnly(part) && part.getBoundingClientRect().height > 1 ? [part] : []);

/** What stands in the middle of its place has no line of its own. */
function isCentring(node: Element): boolean {
  const { alignItems, display, flexDirection, justifyContent, justifyItems, textAlign } = getComputedStyle(node);
  const isMiddle = (value: string) => /center|space-(around|evenly)/.test(value);
  if (display.endsWith("flex")) return isMiddle(flexDirection.startsWith("column") ? alignItems : justifyContent);
  if (display.endsWith("grid")) return isMiddle(justifyItems) || isMiddle(justifyContent);
  return textAlign === "center" || textAlign === "-webkit-center";
}

/** Half the width a shape's line is drawn at: a box around the shape stops at the middle of that line. */
function halfLine(shape: Element): number {
  const { stroke, strokeWidth } = getComputedStyle(shape);
  const drawn = shape instanceof SVGGraphicsElement ? shape.getScreenCTM() : null;
  // Of a turned icon too: its scale is then in both numbers.
  const scale = drawn ? Math.hypot(drawn.a, drawn.b) : 1;
  return stroke === "none" ? 0 : (parseFloat(strokeWidth) || 0) * scale / 2;
}

/** An icon starts where its drawing does: its box has empty room around it. */
function drawingOf(icon: Element): Edges {
  const shapes = [...icon.querySelectorAll("path, circle, rect, line, polyline, polygon, ellipse")].flatMap((shape) => {
    const { height, left, right, width } = shape.getBoundingClientRect();
    return width || height ? [{ left: left - halfLine(shape), right: right + halfLine(shape) }] : [];
  });
  const boxes = shapes.length ? shapes : [icon.getBoundingClientRect()];
  return { left: Math.min(...boxes.map(({ left }) => left)), right: Math.max(...boxes.map(({ right }) => right)) };
}

/** The left line of some words, over all the lines they take; none when they do not show. */
function startOf(words: Text): number[] {
  const range = document.createRange();
  range.selectNodeContents(words);
  const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
  return lines.length ? [Math.min(...lines.map(({ left }) => left))] : [];
}

const drawsBox = (node: Element) => node.matches("img, canvas, video, input, textarea, select") || standsOut(node);

/** Where a reader sees a block start and end. Words end where they end, so only a box or a picture has a right line. */
function edgesOf(node: HTMLElement): Edges | null {
  const box = node.getBoundingClientRect();
  if (node.matches("svg")) return drawingOf(node);
  if (drawsBox(node)) return { left: box.left, right: box.right };
  if (isCentring(node)) return null;
  const parts = [...node.childNodes];
  const words = parts.filter((part) => part instanceof Text).filter((part) => part.data.trim()).flatMap(startOf);
  const inner = parts.filter((part) => part instanceof HTMLElement || part instanceof SVGElement)
    .filter((part) => shown(part) && inFlow(part)).flatMap((part) => edgesOf(part as HTMLElement) ?? []);
  const lefts = [...words, ...inner.map(({ left }) => left)];
  const rights = inner.flatMap(({ right }) => right ?? []);
  // What a list slides past its edge ends nowhere.
  const slides = node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX);
  // A strip pushed along still starts where it did.
  return lefts.length ? { left: Math.min(...lefts) + (slides ? node.scrollLeft : 0), right: slides || !rights.length ? null : Math.max(...rights) } : null;
}

/** The parts of a line of words, such as an age and a volume, stand as the words do. */
const LEAST_PART = 24;
const kindOf = (node: Element) => `${node.localName}.${node.classList[0] ?? ""}`;
const isStack = (parts: readonly Element[]) => parts.every((part, at) =>
  !at || part.getBoundingClientRect().top >= parts[at - 1]!.getBoundingClientRect().bottom - 1);

/** The blocks of a page from top to bottom: a box a reader sees, or a row of things side by side. */
function blocksOf(node: HTMLElement): Block[] {
  const { left, right } = node.getBoundingClientRect();
  const isWholeWidth = left <= 1 && right >= document.documentElement.clientWidth - 1;
  // Words with a link or a figure among them are one block.
  const isWords = [...node.childNodes].some((part) => part instanceof Text ? part.data.trim() : part instanceof Element && getComputedStyle(part).display === "inline");
  const parts = isWords ? [] : partsOf(node);
  // A list is one block, however long it is, or its rows would outvote the page.
  const isList = parts.length > 2 && parts.every((part) => kindOf(part) === kindOf(parts[0]!));
  if ((isWholeWidth || !standsOut(node)) && parts.length && isStack(parts)) return (isList ? parts.slice(0, 1) : parts).flatMap(blocksOf);
  const edges = node.closest("[data-layout-inset]") ? null : edgesOf(node);
  return edges ? [{ node, ...edges, isBox: drawsBox(node) }] : [];
}

/**
 * The line most blocks stand on; of two equally common ones, the upper block's. Where no two agree, the upper box's:
 * words and icons that stand alone draw no line.
 */
function lineOf(blocks: readonly Block[], side: "left" | "right"): number | undefined {
  const places = blocks.flatMap(({ isBox, [side]: at }) => at === null ? [] : [{ at, isBox }]);
  const shared = places.map(({ at, isBox }) => ({ at, isBox, near: places.filter((other) => Math.abs(other.at - at) <= ON_LINE).length }));
  const [first] = shared.toSorted((a, b) => b.near - a.near);
  return first && first.near > 1 ? first.at : shared.find(({ isBox }) => isBox)?.at;
}

/** Blocks of a page that start or end a little beside the others. */
function unevenLines(): string[] {
  const main = document.querySelector<HTMLElement>("main") ?? document.body;
  const blocks = blocksOf(main);
  const start = lineOf(blocks, "left");
  const end = lineOf(blocks, "right");
  return blocks.flatMap(({ node, left, right }) => {
    const sides = [...(start !== undefined && isSlip(left - start, ON_LINE) ? ["left"] : []), ...(end !== undefined && right !== null && isSlip(right - end, ON_LINE) ? ["right"] : [])];
    return sides.length ? [`edges do not line up: ${nameOf(node)} on the ${sides.join(" and ")}`] : [];
  });
}

/** Equal things in a row or a stack, one of them nearer to its neighbor than the rest, or beside the line of the others. */
function unevenGaps(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    if (node.children.length < 3 || node.closest("svg") || !isRead(node)) return [];
    const parts = partsOf(node);
    if (parts.length < 3 || parts.some((part) => kindOf(part) !== kindOf(parts[0]!) || getComputedStyle(part).display === "inline")) return [];
    const boxes = parts.map((part) => part.getBoundingClientRect());
    if (boxes.some(({ height }) => height < LEAST_PART)) return [];
    // In the order a reader meets them: a reversed row has its first part last.
    const gaps = (from: "bottom" | "right", to: "top" | "left") => boxes.toSorted((a, b) => a[to] - b[to])
      .map((box, at, sorted) => at ? box[to] - sorted[at - 1]![from] : null).filter((gap) => gap !== null);
    const [down, across] = [gaps("bottom", "top"), gaps("right", "left")];
    const steps = [down, across].find((each) => each.every((gap) => gap >= -1));
    const lefts = boxes.map(({ left }) => left);
    // Words in the middle, or a list that grows from the end, start where they start.
    const isAside = steps === down && !isCentring(node) && drawsBox(parts[0]!) && new Set(boxes.map(({ width }) => Math.round(width))).size === 1
      && isSlip(Math.max(...lefts) - Math.min(...lefts), ON_LINE);
    return [
      ...(steps && isSlip(Math.max(...steps) - Math.min(...steps)) ? [`gaps are not equal: between the parts of ${nameOf(node)}`] : []),
      ...(isAside ? [`edges do not line up: the parts of ${nameOf(node)}`] : []),
    ];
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
    const isReversed = getComputedStyle(row).direction === "rtl";
    const [before, over, under] = [isReversed ? frame.right - box.right : box.left - frame.left, box.top - frame.top, frame.bottom - box.bottom];
    // A row on the page itself starts on the page's line, and a card's picture may have words under it.
    if (isRinged || before <= EVEN || over < 0 || under < 0 || over + under > box.height) return [];
    return isSlip(before - over) || isSlip(under - over) ? [`gaps are not equal: around the picture of ${nameOf(row)}`] : [];
  });
}

export function alignmentFaults(): string[] {
  return [...new Set([...unevenLines(), ...unevenGaps(), ...unevenPictures()])];
}
