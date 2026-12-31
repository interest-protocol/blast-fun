// Runs inside a page: `layoutFaults()` in `layout-faults.ts` sends this file's text there. It can import nothing.
//
// What a trader would call broken on any screen, whatever it shows. It knows no component, so a new screen is checked
// the day it exists. Each fault is `<kind>: <what it is on>`, with nothing that changes from run to run.

/** A money amount, a percentage or a count, alone in its box: "$9.4K", "−2.7%", "61,170 JOEY". */
const FIGURE = /^[~≈<+\-−]?[$€£]?\d[\d.,₀-₉]*\s?([KMBT%]|[KMBT]?\s?[A-Za-z]{2,10})?$/;
const CONTROLS = "button, a[href], [role=button], [role=tab], [role=radio], [role=switch]";
const PICTURES = "img, svg, canvas, video";
/** `data-layout-cut` says that content is meant to run past its edge, as in a rolling ticker. */
const NOT_READ = "[data-layout-cut], [aria-hidden='true'], [inert], canvas, svg, textarea, input, select";

/** The narrowest place, in letter heights, in which a name cut short still says which one it is. */
const LEAST_ROOM = 2.5;

type Words = Readonly<{ holder: HTMLElement; lines: readonly DOMRect[]; box: DOMRect; text: string }>;

export function nameOf(node: HTMLElement): string {
  // A built module class is its file's hash and its own name: `cyBfFW_checkDot`.
  const own = (node.classList[0] ?? "").replace(/^_?[\w-]{6}_(?=\w)/, "").replace(/^.*module__[\w-]+?__/, "");
  const words = (node.ariaLabel || node.innerText || "").replace(/\s+/g, " ").trim().slice(0, 48);
  return node.localName + (own && `.${own}`) + (words && ` "${words}"`);
}

export function parentsOf(node: Element): Element[] {
  const parents = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement) parents.push(parent);
  return parents;
}

const clips = (value: string) => value === "hidden" || value === "clip";
const scrolls = (value: string) => value === "auto" || value === "scroll";
export const shown = (node: Element) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
/** Words kept for a screen reader: a clipped box of a pixel, or one clipped away whole. */
export const spokenOnly = (node: Element) => [node, ...parentsOf(node)].some((each) => {
  const { clip, clipPath, overflowX } = getComputedStyle(each);
  if (clip !== "auto" || /^inset\((50|100)%/.test(clipPath)) return true;
  const { width, height } = each.getBoundingClientRect();
  return width <= 1 && height <= 1 && clips(overflowX);
});
export const isRead = (node: Element) => shown(node) && !node.closest(NOT_READ) && !spokenOnly(node);

/** A header, a dock or an open window: what it covers is covered for now, not for good. */
function isLayer(node: Element, under: DOMRect): boolean {
  const { position } = getComputedStyle(node);
  if (position === "fixed" || position === "sticky") return true;
  const { width, height } = node.getBoundingClientRect();
  return position === "absolute" && width * height > 4 * under.width * under.height;
}
const inLayerOver = (top: Element, node: Element, box: DOMRect) =>
  [top, ...parentsOf(top)].some((each) => !each.contains(node) && isLayer(each, box));

function wordsOnScreen(): Words[] {
  const found: Words[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const holder = node.parentElement;
    if (!node.data.trim() || !holder || !isRead(holder)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
    if (lines.length) found.push({ holder, lines, box: range.getBoundingClientRect(), text: node.data.replace(/\s+/g, " ").trim() });
  }
  return found;
}

function sidewaysScroll(): string[] {
  const past = document.documentElement.scrollWidth - innerWidth;
  if (past <= 1) return [];
  const held = (node: Element) => parentsOf(node).some((parent) =>
    parent !== document.body && parent !== document.documentElement && getComputedStyle(parent).overflowX !== "visible");
  const wide = [...document.body.querySelectorAll<HTMLElement>("*")]
    .filter((node) => shown(node) && node.getBoundingClientRect().right > innerWidth + 1 && !held(node)).at(-1);
  return [`the page scrolls sideways: ${wide ? nameOf(wide) : "nothing visible"}`];
}

/** A list that slides a few pixels sideways under the finger: something in it is a little too wide. */
function looseSideways(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const past = node.scrollWidth - node.clientWidth;
    return past > 1 && past <= 16 && scrolls(getComputedStyle(node).overflowX) && isRead(node) ? [`a list slides a little sideways: ${nameOf(node)}`] : [];
  });
}

/** The nearest box that hides what runs past its left or right edge; null when the reader can scroll to it. */
function edgeThatCuts({ holder, box }: Words): Element | null {
  for (const edge of [holder, ...parentsOf(holder)]) {
    const { overflowX, position } = getComputedStyle(edge);
    if (edge === document.body || scrolls(overflowX)) return null;
    if (clips(overflowX)) {
      const frame = edge.getBoundingClientRect();
      // Letters may lean a pixel or two past their box.
      if (Math.max(box.right - frame.right, frame.left - box.left) > 2) return edge;
    }
    if (position === "fixed") return null;
  }
  return null;
}

/** Words that end with no mark, and a figure that ends anywhere but at its last digit: "$12.4…" is another amount. */
function cutWords(words: Words): string[] {
  const { holder, text } = words;
  // A list may slide under the finger, a figure in a box of its own may not.
  const slides = FIGURE.test(text) && [holder, ...parentsOf(holder)].find((node) => scrolls(getComputedStyle(node).overflowX)) as HTMLElement | undefined;
  if (slides && slides.innerText.trim() === text && slides.scrollWidth > slides.clientWidth + 1) return [`a figure is cut: ${nameOf(holder)}`];
  const edge = edgeThatCuts(words);
  if (!edge) return [];
  const { paddingLeft, paddingRight, textOverflow, webkitLineClamp } = getComputedStyle(edge);
  if (textOverflow !== "ellipsis" && webkitLineClamp === "none") return [`words are cut: ${nameOf(words.holder)}`];
  // Three letters and a mark tell nobody which coin it is.
  const room = edge.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
  if (room < LEAST_ROOM * parseFloat(getComputedStyle(words.holder).fontSize)) return [`words have no room: ${nameOf(words.holder)}`];
  return FIGURE.test(words.text) ? [`a figure is cut: ${nameOf(words.holder)}`] : [];
}

/** A figure, a short label or the word on a button reads as one thing: it stays on one line. */
function brokenLines({ holder, lines, text }: Words): string[] {
  if (new Set(lines.map(({ top }) => Math.round(top / 4))).size < 2) return [];
  if (FIGURE.test(text)) return [`a figure breaks over two lines: ${nameOf(holder)}`];
  const button = holder.closest<HTMLElement>("button, [role=tab], [role=radio]");
  return button && text.length <= 16 && button.innerText.trim() === text ? [`a button's words break over two lines: ${nameOf(button)}`] : [];
}

/** The words of one label, in one element or in several. A label written as two lines (`innerText` has the break) may have them. */
function brokenLabels(words: readonly Words[]): string[] {
  const labels = Map.groupBy(words, ({ holder }) => holder.closest<HTMLElement>("dt"));
  return [...labels].flatMap(([label, parts]) => {
    const text = label?.innerText.trim();
    if (!label || !text || text.length > 24 || text.includes("\n")) return [];
    const [first, ...rest] = parts.flatMap(({ lines }) => lines).sort((a, b) => a.top - b.top);
    // Smaller letters start lower on the same line, but never under its middle.
    return first && rest.some(({ top }) => top > first.top + first.height / 2) ? [`a label breaks over two lines: ${nameOf(parts.length === 1 ? parts[0]!.holder : label)}`] : [];
  });
}

/** A box a reader sees: filled, outlined or shadowed. */
function isDrawn(node: Element): boolean {
  const { backgroundColor, borderLeftStyle, borderLeftWidth, boxShadow } = getComputedStyle(node);
  return !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor) || boxShadow !== "none" || (borderLeftStyle !== "none" && parseFloat(borderLeftWidth) > 0);
}

/** Words pressed against the edge of the button drawn around them. */
function wordsAgainstEdge({ holder, box }: Words): string[] {
  const button = holder.closest<HTMLElement>("button, a[href], [role=button]");
  const drawn = [holder, ...parentsOf(holder)].find((node) => button?.contains(node) && isDrawn(node));
  if (!button || !drawn) return [];
  const frame = drawn.getBoundingClientRect();
  const room = Math.min(box.left - frame.left, frame.right - box.right);
  return frame.height > 20 && frame.height < 64 && room < 3 ? [`words touch the edge of their button: ${nameOf(button)}`] : [];
}

/** How far two boxes lie over each other, less the empty space above and below letters. */
function overlap(one: DOMRect, other: DOMRect): boolean {
  const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
  const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
  return across > 3 && down > .45 * Math.min(one.height, other.height);
}

/** What a reader sees of a box: less what the boxes around it cut off, as an ellipsis or the end of a list does. */
function seenOf(box: DOMRect, around: readonly Element[]): DOMRect {
  let { left, right, top, bottom } = box;
  for (const edge of around) {
    const { overflowX, overflowY } = getComputedStyle(edge);
    const frame = edge.getBoundingClientRect();
    if (overflowX !== "visible") [left, right] = [Math.max(left, frame.left), Math.min(right, frame.right)];
    if (overflowY !== "visible") [top, bottom] = [Math.max(top, frame.top), Math.min(bottom, frame.bottom)];
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

/** Words that lie over other words. */
function wordsOverWords(all: readonly Words[]): string[] {
  const lines = all.flatMap(({ holder, lines }) => lines.map((line) => ({ holder, line: seenOf(line, [holder, ...parentsOf(holder)]) })))
    .filter(({ holder, line }) => {
      if (!line.width || !line.height) return false;
      const hit = document.elementFromPoint(line.left + line.width / 2, line.top + line.height / 2);
      return hit !== null && !inLayerOver(hit, holder, line);
    })
    .sort((a, b) => a.line.top - b.line.top);
  const faults = [];
  for (const [at, { holder, line }] of lines.entries()) {
    for (const other of lines.slice(at + 1)) {
      if (other.line.top > line.bottom) break;
      if (other.holder !== holder && overlap(line, other.line)) faults.push(`words lie over words: ${nameOf(holder)} and ${nameOf(other.holder)}`);
    }
  }
  return faults;
}

/** Words with a picture on top of them. */
function wordsUnderPicture({ holder, lines }: Words): string[] {
  const line = seenOf(lines[0]!, [holder, ...parentsOf(holder)]);
  const under = [.15, .5, .85].map((part) => document.elementFromPoint(line.left + line.width * part, line.top + line.height / 2))
    .find((hit) => line.width > 0 && line.height > 0 && hit?.closest(PICTURES) && !hit.contains(holder) && !inLayerOver(hit, holder, line));
  return under ? [`a picture lies over words: ${nameOf(holder)}`] : [];
}

function coveredControl(control: HTMLElement): string[] {
  if (!isRead(control) || control.matches(":disabled") || getComputedStyle(control).pointerEvents === "none") return [];
  const box = control.getBoundingClientRect();
  const seen = seenOf(box, parentsOf(control));
  const hit = seen.width > 2 && seen.height > 2 ? document.elementFromPoint(seen.left + seen.width / 2, seen.top + seen.height / 2) as HTMLElement | null : null;
  if (!hit || control.contains(hit) || hit.contains(control) || inLayerOver(hit, control, box)) return [];
  // A whole row that is a link has smaller controls standing on it.
  const over = hit.closest(CONTROLS)?.getBoundingClientRect();
  if (over && box.width * box.height > 4 * over.width * over.height) return [];
  return [`a control is covered: ${nameOf(control)} by ${nameOf(hit)}`];
}

/** Values a program shows by mistake. */
const nonsense = ({ holder, text }: Words) => /\b(NaN|undefined|Infinity)\b|\[object |^null$/.test(text) ? [`a value is no value: ${nameOf(holder)}`] : [];

/** A label with nothing beside it reads as zero: say "0" or draw the dash. */
function blankFigures(): string[] {
  return [...document.querySelectorAll<HTMLElement>("dd")]
    .filter((cell) => isRead(cell) && !cell.innerText.trim() && !cell.querySelector(`${PICTURES}, [aria-label], [aria-busy], [aria-hidden]`))
    .map((cell) => `a labelled figure is blank: ${nameOf(cell.parentElement ?? cell)}`);
}

/** Choices side by side whose words stand as close as the letters in a word. */
function choicesThatMeet(words: readonly Words[]): string[] {
  const choices = words.flatMap(({ holder, box }) => {
    const choice = holder.closest<HTMLElement>("[role=tab], [role=radio]");
    return choice && !isDrawn(choice) ? [{ choice, box }] : [];
  });
  return choices.flatMap(({ choice, box }) => choices
    .filter((next) => next.choice !== choice && next.choice.parentElement === choice.parentElement
      && next.box.left > box.left && next.box.left - box.right < 4 && next.box.top < box.bottom && next.box.bottom > box.top)
    .map((next) => `two choices read as one word: ${nameOf(choice)} and ${nameOf(next.choice)}`));
}

export function layoutFaults(): string[] {
  // A line that rolls through its window is cut at every moment.
  const rolling = new Set(document.getAnimations().flatMap(({ effect }) =>
    effect instanceof KeyframeEffect && effect.getTiming().iterations === Infinity && effect.target ? [effect.target] : []));
  const words = wordsOnScreen().filter(({ holder }) => ![...rolling].some((target) => target.contains(holder) && target !== document.body));
  return [...new Set([
    ...sidewaysScroll(),
    ...looseSideways(),
    ...words.flatMap((each) => [...cutWords(each), ...brokenLines(each), ...wordsAgainstEdge(each), ...wordsUnderPicture(each), ...nonsense(each)]),
    ...wordsOverWords(words),
    ...blankFigures(),
    ...choicesThatMeet(words),
    ...brokenLabels(words),
    ...[...document.querySelectorAll<HTMLElement>(CONTROLS)].flatMap(coveredControl),
  ])];
}

/** Fading in place is no motion. These take a thing across the screen, turn it or change its size. */
const MOTION = ["transform", "translate", "rotate", "scale", "offsetDistance", "backgroundPositionX", "backgroundPositionY", "strokeDashoffset", "left", "top"];

export function motionThatStays(): string[] {
  const moving = document.getAnimations().flatMap(({ effect, playState }) => {
    if (playState !== "running" || !(effect instanceof KeyframeEffect) || effect.getTiming().iterations !== Infinity) return [];
    const frames = effect.getKeyframes();
    const isMotion = MOTION.some((property) => new Set(frames.map((frame) => frame[property])).size > 1);
    return isMotion && effect.target && shown(effect.target) ? [`it goes on moving under Reduce Motion: ${nameOf(effect.target as HTMLElement)}`] : [];
  });
  return [...new Set(moving)];
}

/** The browser's own thin blue line, where every other stop of the Tab key shows ours. */
export function strangeFocusRing(): string[] {
  const node = document.activeElement;
  if (!node || node === document.body || !node.matches(":focus-visible")) return [];
  return getComputedStyle(node).outlineStyle === "auto" ? [`the browser's own focus ring: ${nameOf(node as HTMLElement)}`] : [];
}

/** The least a finger hits: the kit draws 36 px high and pads it to 44, and a row of choices may stand closer side by side. */
const FINGER = { down: 40, across: 32 };

/**
 * How far a press lands on the control, from its middle out: a pad around it counts, a neighbour's pad over it does not.
 * A dock over it, or the end of the screen, is there for now: the reader scrolls it free.
 */
function reach(control: Element, box: DOMRect, across: 0 | 1): number {
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  const hitAt = (step: number) => document.elementFromPoint(x + step * across, y + step * (1 - across));
  const lands = (step: number) => {
    const hit = hitAt(step);
    return !hit || control.contains(hit) || inLayerOver(hit, control, box);
  };
  // Something stands on its middle: a dock, or what `coveredControl` calls a fault. Round it there is no control to measure,
  // only gaps between docks, whose backdrop can belong to the page itself.
  const middle = hitAt(0);
  if (middle && !control.contains(middle)) return Infinity;
  let size = 1;
  for (const way of [-1, 1]) for (let step = 1; step <= 22 && lands(way * step); step++) size++;
  return size;
}

/** A box that is whole on the screen: no list or window cuts a part of it off. */
function isWhole(node: Element, box: DOMRect): boolean {
  const seen = seenOf(box, parentsOf(node));
  return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth
    && seen.width > box.width - 1 && seen.height > box.height - 1;
}

/** Controls a thumb misses. Links inside a sentence are as high as their line, and a big one may hold smaller ones. */
export function smallTargets(): string[] {
  const faults = [...document.querySelectorAll<HTMLElement>(CONTROLS)].flatMap((control) => {
    if (!isRead(control) || control.matches(":disabled") || getComputedStyle(control).display === "inline") return [];
    const box = control.getBoundingClientRect();
    if (box.width < 2 || !isWhole(control, box)) return [];
    const isSmall = (box.height < FINGER.down && reach(control, box, 0) < FINGER.down) || (box.width < FINGER.across && reach(control, box, 1) < FINGER.across);
    return isSmall ? [`a control is too small for a finger: ${nameOf(control)}`] : [];
  });
  return [...new Set(faults)];
}
