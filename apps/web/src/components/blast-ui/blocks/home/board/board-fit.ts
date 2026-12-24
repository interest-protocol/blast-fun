/*
 * What fits on a square, and how big. The ticker is always there, then what you hold, then the market cap. The picture
 * gets the room that is left.
 */

export type SquareWords = Readonly<{
  symbol: string;
  cap: string | null;
  change: string | null;
  /** What you hold, in dollars. Null when you hold none of it. */
  own: string | null;
  gain: string | null;
  graduated: boolean;
}>;

/** A change beside a figure: in full, only its direction, or not at all. */
export type SquareChange = "text" | "arrow" | "none";

/** Sizes in pixels. */
export type SquareFit = Readonly<{
  /** The picture stands beside the words, on a low and wide square. */
  flat: boolean;
  pad: number;
  gap: number;
  /** 0 when there is no room for one. */
  picture: number;
  symbol: number;
  cap: number;
  own: number;
  showsCap: boolean;
  /** Room for the graduated mark before the ticker. */
  marked: boolean;
  change: SquareChange;
  gain: SquareChange;
  /** Room for the price line behind the words. */
  lined: boolean;
  /** Room to say "Buying 2 SUI" in the place of what stands under the ticker. */
  says: boolean;
}>;

/** Geist's own letter widths, in letters of the same size, rounded into a few kinds. */
const LETTERS: readonly (readonly [RegExp, number])[] = [
  [/[Iijl.,:;!|']/, .31], [/[frt-]/, .46], [/[MWmw%@]/, .95], [/[A-Z0-9$&]/, .7], [/[\u0020-\u024F\u2212]/, .63],
];
/** A letter of another script, or an emoji. */
const OTHER_LETTER = 1.1;

/** About how wide a text is, in letters of its own size. */
export function textWidth(text: string): number {
  return [...text].reduce((sum, letter) => sum + (LETTERS.find(([kind]) => kind.test(letter))?.[1] ?? OTHER_LETTER), 0);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The graduated mark and the space after it, in letters of the ticker. */
const MARK = 1.24;
const ARROW = 12;
const LEAST_PICTURE = 18;
/** "Still buying 2.5", with the pay coin's mark. */
const LEAST_SAYS = 116;

/** The ticker's size: as big as its room allows. The graduated mark goes when the ticker needs that room. */
function symbolSize({ symbol, graduated }: SquareWords, room: number, most: number): Readonly<{ size: number; marked: boolean }> {
  const wide = textWidth(symbol);
  const size = Math.min(room / (wide + (graduated ? MARK : 0)), most, room * .2, 30);
  if (size >= 13) return { size, marked: graduated };
  const marked = graduated && room / (wide + MARK) >= 12.5;
  return { size: clamp(room / (wide + (marked ? MARK : 0)), 12, 13), marked };
}

function changeBeside(figure: number, change: string | null, size: number, room: number): SquareChange {
  if (change === null) return "none";
  if (figure + (textWidth(change) + .4) * size <= room) return "text";
  return figure + ARROW <= room ? "arrow" : "none";
}

export function squareFit(w: number, h: number, words: SquareWords): SquareFit {
  const pad = clamp(Math.min(w, h) * .065, 5, 14);
  const width = w - 2 * pad;
  const height = h - 2 * pad;
  const flat = w / h > 1.5 && h < 160;
  const room = (flat ? width * .56 : width) - 4;
  const { size: symbol, marked } = symbolSize(words, room, height * (flat ? .27 : .165));
  const cap = clamp(symbol * .64, 12, 17);
  const own = clamp(symbol * .82, 13, 24);
  const holds = words.own !== null;
  const capLine = cap * 1.36;
  const full = symbol * 1.14 + capLine + (holds ? own * 1.36 + 2 : 0);
  const capWide = textWidth(words.cap ?? "") * cap;
  // What you hold counts more than the market cap: on a small square the cap makes room for the picture.
  const showsCap = capWide <= room && (!holds || (flat ? full <= height : height - full >= Math.max(24, height * .37)));
  const need = showsCap ? full : full - capLine;
  const gap = clamp(height * .045, 3, 12);
  const picture = Math.round(flat ? Math.min(height, width * .4) : clamp(Math.min(width * .92, height - need - gap), 0, 240));
  return {
    flat, pad, gap, symbol, cap, own, showsCap, marked,
    picture: picture < LEAST_PICTURE ? 0 : picture,
    change: changeBeside(capWide, words.change, cap, room),
    gain: holds ? changeBeside((textWidth(words.own!) + .84) * own, words.gain, cap, room) : "none",
    lined: Math.min(w, h) >= 100,
    says: room >= LEAST_SAYS && (holds || words.cap !== null),
  };
}
