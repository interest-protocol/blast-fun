import type { CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { positionSignals, traderMarks, type SignalMark, type NameBox } from "./trader-marks.ts";
import { registerIndicator, utils, type Chart } from "klinecharts";
import { drawnTag, PRICE_TAG_PX, ticksUnderRow, ticksUnderTag, tickScale } from "./kline-model.ts";
import { edgePriceBoxes, type EdgePriceWidths } from "./people-bubbles.ts";
import type { TradeLevel } from "./trade-levels.ts";

export const BLAST_LEVELS = "blastLargeTrades";
/** The current price's line and tag. Its point holds the price now, which an old candle does not close at. */
export const BLAST_PRICE_NOW = "blastPriceNow";
export type LevelStudy = Readonly<{
  levels: readonly TradeLevel[];
  interval: CandleInterval;
  floor: number;
  top: number;
  touch: boolean;
  /** The marks are placed but not shown yet, so no line leads to one. */
  held?: boolean;
  publish: (marks: SignalMark[]) => void;
  colors: Readonly<{ up: string; down: string; card: string; ink: string; family: string }>;
  /** The key levels (ATH, graduation, your entry) whose names sit at the plot's right edge, read at each draw. */
  keyNames?: () => readonly KeyName[];
}>;

/** A key level's line value on the price axis, its name and its formatted value. */
export type KeyName = Readonly<{ value: number; label: string; text: string }>;

/** A key level's chip: 11px semibold text on a 16px row, so stacked chips sit a row and a gap apart. */
export const KEY_CHIP_TEXT = { size: 11, weight: 600 } as const;
export const KEY_CHIP_HEIGHT = 16;
const KEY_NAME_ROW = KEY_CHIP_HEIGHT + 2;
const KEY_EDGE = KEY_CHIP_HEIGHT / 2 + 2;
/** From the current price's row to the nearest chip's: half of each, and a gap. */
const KEY_TAG_GAP = (KEY_CHIP_HEIGHT + PRICE_TAG_PX) / 2 + 2;
/** The room between the name chip's right end and the price axis, where the value chip starts. */
export const KEY_NAME_INSET = 2;
/** A name chip's padding on each side; its box is the text plus twice this. */
export const KEY_CHIP_PAD = 5;

type Chip = Readonly<{ y: number; index: number }>;

/** Clamp each chip between the previous row and the space the remaining rows need. */
function stackChips(ordered: readonly Chip[], from: number, to: number, rows: number[]) {
  let top = from;
  for (const [rank, { y, index }] of ordered.entries()) {
    rows[index] = Math.max(top, Math.min(to - (ordered.length - rank - 1) * KEY_NAME_ROW, y));
    top = rows[index] + KEY_NAME_ROW;
  }
}

/** How many chips stack in `space`, measured from the first chip's centre to the last one's limit. */
const chipRoom = (space: number) => Math.max(0, Math.floor(space / KEY_NAME_ROW) + 1);

/** Where the current price's tag stands on the axis, or null when the chart shows none. */
export function priceTagRow(chart: Pick<Chart, "getOverlays">, pixel: (value: number) => number, height: number): number | null {
  const now = chart.getOverlays({ name: BLAST_PRICE_NOW })[0]?.points[0]?.value;
  return now === undefined ? null : drawnTag(pixel(now), height);
}

/**
 * Stack labels in price order while leaving the dashed lines at the actual prices.
 * Equal prices beyond either edge put the first listed chip closest to that edge.
 * `tag` is the current price's row on the axis: right after a buy the entry sits on it, so a chip steps to
 * its own side of the tag instead of covering the price now, or to the other side when its own is full.
 */
export function keyChipRows(pixels: readonly number[], height: number, tag: number | null = null): number[] {
  const ordered = pixels.map((y, index) => ({ y, index }))
    .sort((a, b) => a.y - b.y || (a.y > height ? b.index - a.index : a.index - b.index));
  const rows: number[] = [];
  const end = height - KEY_EDGE;
  const over = tag === null ? 0 : chipRoom(tag - KEY_TAG_GAP - KEY_EDGE);
  const under = tag === null ? 0 : chipRoom(end - tag - KEY_TAG_GAP);
  // No price on the axis, or a plot too short to clear it.
  if (tag === null || over + under < ordered.length) {
    stackChips(ordered, KEY_EDGE, end, rows);
    return rows;
  }
  const higher = ordered.filter(({ y }) => y < tag).length;
  const split = Math.max(ordered.length - under, Math.min(over, higher));
  stackChips(ordered.slice(0, split), KEY_EDGE, tag - KEY_TAG_GAP, rows);
  stackChips(ordered.slice(split), tag + KEY_TAG_GAP, end, rows);
  return rows;
}

/** The axis ticks under the current price's tag and under the lines' values, by index: a number half behind a tag reads as another price. Whole px, as the chart places them, or a level at the price now takes the other side of its tag. */
export function ticksUnderTags(ticks: Parameters<typeof tickScale>[0], now: number | null, levels: readonly number[], height: number, at = tickScale(ticks)): number[] {
  const rows = at && levels.length ? keyChipRows(levels.map(level => Math.round(at(level))), height, now === null ? null : drawnTag(at(now), height)) : [];
  return [...new Set([...ticksUnderTag(ticks, now, height, at), ...rows.flatMap(row => ticksUnderRow(ticks, row))])].sort((a, b) => a - b);
}

/** A level beyond the view points past the edge, on its name: the axis has room for its value alone. Both share one row. */
export function keyLevelName(y: number, height: number, name: Readonly<{ label: string; value: string }>, row = keyChipRows([y], height)[0]) {
  const arrow = y < 0 ? " ↑" : y > height ? " ↓" : "";
  return { y: row, text: name.label + arrow, value: name.value, pinned: Boolean(arrow) };
}

/** The box each key level's name chip covers at the plot's right edge, `width` wide. */
export function keyNameBoxes(names: readonly KeyName[], pixel: (value: number) => number, height: number, width: number, measure: (text: string) => number, tag: number | null = null): NameBox[] {
  const values = names.map(name => name.value);
  const pixels = values.map(pixel);
  const rows = keyChipRows(pixels, height, tag);
  return names.map((name, index) => {
    const right = width - KEY_NAME_INSET;
    const top = rows[index] - KEY_CHIP_HEIGHT / 2;
    return { top, bottom: top + KEY_CHIP_HEIGHT, left: right - Math.ceil(measure(keyLevelName(pixels[index], height, { label: name.label, value: name.text }, rows[index]).text)) - 2 * KEY_CHIP_PAD, right };
  });
}

/** What the chart draws for one bar, in px: its left and right edge, and its high and low. */
type DrawnBar = Readonly<{ left: number; right: number; high: number; low: number }>;

/**
 * `box`, or the same row at the plot's left edge when it would cover candles that the left edge would not. The bar readout can cover it there, only while a bar is read.
 * In Live it always stands there: past the newest candle each buy and sell shows as it lands.
 */
export function clearOfCandles(box: NameBox, bars: readonly DrawnBar[], live = false): NameBox {
  const covers = ({ left, right, top, bottom }: NameBox) =>
    bars.some(bar => bar.right > left && bar.left < right && bar.low > top && bar.high < bottom);
  const moved = { ...box, left: KEY_NAME_INSET, right: KEY_NAME_INSET + box.right - box.left };
  return live || (covers(box) && !covers(moved)) ? moved : box;
}

/** Only Live draws seconds. */
const isLive = (chart: Chart) => chart.getPeriod()?.type === "second";

/** The visible bars near either edge, as far in as `reach` px: a name there can cover no other. */
function drawnBars(chart: Chart, pixel: (value: number) => number, reach: number): DrawnBar[] {
  const bars = chart.getDataList();
  const { realFrom, realTo } = chart.getVisibleRange();
  const { bar, halfGapBar: half } = chart.getBarSpace();
  const from = Math.max(0, realFrom), to = Math.min(realTo, bars.length);
  const near = Math.ceil(reach / bar) + 1;
  const shown = to - from > 2 * near ? [...bars.slice(from, from + near), ...bars.slice(to - near, to)] : bars.slice(from, to);
  const points = [chart.convertToPixel(shown.map(({ timestamp }) => ({ timestamp })), { paneId: "candle_pane" })].flat();
  return shown.map(({ high, low }, index) => {
    const x = points[index]?.x ?? 0;
    return { left: x - half, right: x + half, high: pixel(high), low: pixel(low) };
  });
}

/** Where one name's chip stands, its row and width known. */
export function drawnNameBox(chart: Chart, name: Readonly<{ y: number; text: string }>, pixel: (value: number) => number, width: number): NameBox {
  const right = width - KEY_NAME_INSET;
  const top = name.y - KEY_CHIP_HEIGHT / 2;
  const box = { top, bottom: top + KEY_CHIP_HEIGHT, left: right - nameWidth(chart, name.text), right };
  return clearOfCandles(box, drawnBars(chart, pixel, width - box.left), isLive(chart));
}

function nameWidth(chart: Chart, text: string) {
  const { family } = chart.getStyles().yAxis.tickText;
  return Math.ceil(utils.calcTextWidth(text, KEY_CHIP_TEXT.size, KEY_CHIP_TEXT.weight, family)) + 2 * KEY_CHIP_PAD;
}

/** The key levels' name chips as the chart draws them now: every mark on the plot keeps clear of these. */
export function drawnNameBoxes(chart: Chart, names: readonly KeyName[], pixel: (value: number) => number, { width, height }: Readonly<{ width: number; height: number }>): NameBox[] {
  if (!names.length) return [];
  const boxes = keyNameBoxes(names, pixel, height, width, text => nameWidth(chart, text) - 2 * KEY_CHIP_PAD, priceTagRow(chart, pixel, height));
  const bars = drawnBars(chart, pixel, width - Math.min(...boxes.map(box => box.left)));
  return boxes.map(box => clearOfCandles(box, bars, isLive(chart)));
}

/** How wide the chart library writes the highest and the lowest price of `bars`. */
export function edgePriceWidths(chart: Chart, bars: readonly Readonly<{ high: number; low: number }>[]): EdgePriceWidths {
  const { high, low } = chart.getStyles().candle.priceMark;
  const wide = (price: number, { textSize, textWeight, textFamily }: typeof high) => {
    const text = chart.getThousandsSeparator().format(utils.formatPrecision(price, chart.getSymbol()?.pricePrecision));
    return Math.ceil(utils.calcTextWidth(chart.getDecimalFold().format(text), textSize, textWeight, textFamily));
  };
  return { high: wide(Math.max(...bars.map((bar) => bar.high)), high), low: wide(Math.min(...bars.map((bar) => bar.low)), low) };
}

/** The left end of the names in the rows from `top` to `bottom`, or null when there are none: what stands there ends before it. */
export function namesFrom(boxes: readonly NameBox[], top: number, bottom: number): number | null {
  const met = boxes.filter(box => box.bottom > top && box.top < bottom);
  return met.length ? Math.min(...met.map(box => box.left)) : null;
}

export function registerLevelStudy() {
  registerIndicator<unknown, unknown, LevelStudy>({
    name: BLAST_LEVELS,
    precision: 16,
    figures: [],
    calc: () => [],
    createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }),
    draw: ({ chart, ctx, indicator, bounding, xAxis, yAxis }) => {
      const { levels, interval, floor, top, publish, colors } = indicator.extendData;
      const bottom = bounding.height - floor;
      if (bottom <= 0) { publish([]); return true; }
      const bars = chart.getDataList();
      const { realFrom, realTo } = chart.getVisibleRange();
      const positions = new Map<number, number>();
      const visible = [];
      const seen = bars.slice(Math.max(0, realFrom), Math.max(0, realTo));
      for (const [index, bar] of seen.entries()) {
        const i = Math.max(0, realFrom) + index;
        const x = xAxis.convertToPixel(i);
        if ((bar.volume ?? 0) > 0) positions.set(bar.timestamp, x);
        visible.push({ x, high: yAxis.convertToPixel(bar.high), low: yAxis.convertToPixel(bar.low) });
      }
      const fills = traderMarks(levels, interval, positions, price => yAxis.convertToPixel(price), bottom, bounding.width);
      ctx.save();
      const names = drawnNameBoxes(chart, indicator.extendData.keyNames?.() ?? [], value => yAxis.convertToPixel(value), bounding);
      const prices = fills.length ? edgePriceBoxes(visible.map(({ x, high, low }) => ({ x, top: high, bottom: low })), bounding.width, edgePriceWidths(chart, seen)) : [];
      const marks = positionSignals(fills, visible, top, bottom, bounding.width, indicator.extendData.touch, [...names, ...prices], chart.getBarSpace().halfGapBar);
      publish(marks);
      for (const { x, y, stem, anchorX } of marks) {
        if (stem === undefined || indicator.extendData.held) continue;
        ctx.globalAlpha = .55;
        ctx.strokeStyle = colors.ink;
        ctx.beginPath();
        ctx.moveTo(anchorX ?? x, stem);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      return true;
    },
  });
}
