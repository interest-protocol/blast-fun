import { artworkColors as c, bondingPaint, pnlPaint as ink } from "../../artwork-colors.ts";

/** The most a card's line under the coin holds: two lines at the card's description size. */
export const CARD_NOTE_LIMIT = 96;

/**
 * What a coin's share card states. Every figure is already written for display: market caps in
 * dollars where the quote has a rate, otherwise in the quote coin ("12.4K ONE").
 */
export type CoinShareModel = Readonly<{
  coinType: string;
  iconUrl: string | null;
  symbol: string;
  name: string | null;
  /** The pair's quote coin, only when it is not SUI. */
  quote: string | null;
  stage: "bonding" | "graduating" | "graduated" | "trading";
  /** Market caps: now, at the first trade, and when the curve fills. */
  cap: string | null;
  /** The coin's own price in dollars: what the card leads with where no supply is tracked, so there is no market cap. */
  price?: string | null;
  /** The page's headline still waits for its price, so an opened card holds the leading figure's place for it. */
  capPending?: boolean;
  /** The headline only keeps an old price while live data returns: a card never states it, and takes the live one when it lands. */
  capLate?: boolean;
  /** The checkpoint of the viewer's own latest trade: a new one makes an open card take the figures again. */
  ownTrade?: number | null;
  start: string | null;
  end: string | null;
  /** Bonding progress, 0 to 100. */
  progress: number | null;
  /** The share of each curve sell that is burned. */
  sellBurnBps: number | null;
  /** The coin's own short description, the editable line's starting text. */
  note: string;
  url: string;
}>;

export const STAGE = {
  bonding: { label: "Bonding", tint: ink.pink },
  graduating: { label: "Graduating", tint: c.goldEnd },
  graduated: { label: "Graduated", tint: c.gain },
  trading: { label: "Trading", tint: ink.label },
} as const;

/** The card's text column: everything left of the QR code. */
export const NOTE_WIDTH = 840;
const NOTE_SIZE = 30;
export const BAR = { x: 44, y: 470, width: 856, height: 18 } as const;

/** The coin's description when it fits the card whole, else its first sentence when that does, else nothing. */
export function shortNote(text: string | null | undefined): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= CARD_NOTE_LIMIT) return clean;
  const sentence = /^.+?[.!?](?=\s|$)/.exec(clean)?.[0];
  return sentence && sentence.length <= CARD_NOTE_LIMIT ? sentence : "";
}

/** Inter Bold's rough advance per character, in em: enough to wrap two lines without measuring the page. */
function advance(char: string) {
  if (/[ il.,:;'|!]/.test(char)) return .3;
  if (/[mwMW@%]/.test(char)) return .95;
  if (/[A-Z0-9&]/.test(char)) return .7;
  return char.charCodeAt(0) > 0x2000 ? 1 : .56;
}

function textWidth(text: string, size: number) {
  return [...text].reduce((sum, char) => sum + advance(char), 0) * size;
}

function breakWord(word: string, width: number, size: number, out: string[]): string {
  let rest = word;
  while (textWidth(rest, size) > width) {
    let cut = rest.length - 1;
    while (cut > 1 && textWidth(rest.slice(0, cut), size) > width) cut--;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return rest;
}

/** Up to `lines` lines no wider than `width`; a word longer than a line breaks inside itself. */
export function wrapNote(text: string, width: number, size: number, lines = 2): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter(Boolean)) {
    const next = line ? line + " " + word : word;
    if (textWidth(next, size) <= width) line = next;
    else {
      if (line) out.push(line);
      line = breakWord(word, width, size, out);
    }
  }
  if (line) out.push(line);
  return out.slice(0, lines);
}

export function bondLabel(percent: number) {
  return `${percent.toLocaleString("en-US", { maximumFractionDigits: percent > 99.9 || percent < 0.1 ? 2 : 1 })}%`;
}

function burnText(bps: number) {
  return `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% sell burn`;
}

/** The top-right tags, matte chips like the coin page's: the stage (a tinted dot) and the sell burn (a flame). */
export const CHIP = { right: 1156, y: 41, height: 52, pad: 22, mark: 24, gap: 12, size: 26 } as const;

function chips(stage: string, burn: string | null) {
  const width = (text: string) => Math.round(CHIP.pad * 2 + CHIP.mark + CHIP.gap + textWidth(text, CHIP.size) * 1.04);
  const stageWidth = width(stage);
  const stageX = CHIP.right - stageWidth;
  const burnWidth = burn ? width(burn) : 0;
  return { stage: { x: stageX, width: stageWidth }, burn: burn ? { x: stageX - CHIP.gap - burnWidth, width: burnWidth } : null };
}

export function barPaint(stage: CoinShareModel["stage"], percent: number | null) {
  if (stage === "graduated") return c.gain;
  return stage === "graduating" ? c.goldEnd : bondingPaint(percent ?? 0, "post");
}

/** The progress block's words and paint: the bar, the figure over its end, and the caps under its ends. */
function progressText(model: CoinShareModel) {
  const { stage, progress, start, end } = model;
  const done = stage === "graduated" || stage === "graduating";
  // A listed coin or a graduated presale has no curve to draw.
  if (progress === null && !start && !end) return null;
  const percent = done ? 100 : progress;
  const fill = barPaint(stage, percent);
  return {
    title: done ? "Bonding curve" : "Bonding progress",
    figure: percent === null ? null : bondLabel(percent),
    figureFill: done ? fill : ink.ink,
    fill,
    filled: percent === null ? null : Math.round(BAR.width * Math.min(100, Math.max(0, percent)) / 100),
    left: start ? (done ? "Started at " : "Start ") + start : "",
    right: end ? (stage === "graduated" ? "Graduated at " : "Graduates at ") + end : "",
  };
}

export type CardProgress = NonNullable<ReturnType<typeof progressText>>;

/** Everything the artwork writes, laid out: the component only draws it. */
export function cardText(model: CoinShareModel, note: string) {
  const stage = STAGE[model.stage];
  const ticker = model.symbol.length <= 16 ? "$" + model.symbol : "$" + model.symbol.slice(0, 14) + "…";
  const name = model.name && model.name !== model.symbol ? model.name : "";
  const byPrice = model.cap === null && model.price != null;
  const capLabel = byPrice ? "Price" : "Market cap";
  const lead = byPrice ? model.price : model.cap;
  const cap = (model.capPending ? null : lead) ?? "—";
  const burn = model.sellBurnBps ? burnText(model.sellBurnBps) : null;
  const progress = progressText(model);
  const lines = wrapNote(note, NOTE_WIDTH, NOTE_SIZE).map((text, i) => ({ id: i ? "second" : "first", text, squeeze: textWidth(text, NOTE_SIZE) > NOTE_WIDTH }));
  const label = ["Blast", ticker, model.quote ? "paired with " + model.quote : "", stage.label, capLabel + " " + cap,
    progress?.figure ? progress.title + " " + progress.figure : "", progress?.left ?? "", progress?.right ?? "", burn ?? "", note]
    .filter(Boolean).join(", ");
  return {
    stage, ticker, name, cap, capLabel, burn, progress, lines, label, chips: chips(stage.label, burn),
    tickerSize: Math.min(44, 560 / (ticker.length + (model.quote ? model.quote.length + 3 : 0))),
    nameSize: Math.min(28, 900 / Math.max(1, name.length)),
    capSize: Math.min(128, 1300 / cap.length),
  };
}

/** The saved file's name: `blast-<ticker>.png`. */
export function cardFileName(symbol: string) {
  const slug = symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `blast-${slug || "coin"}.png`;
}
