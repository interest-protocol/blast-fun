import type { CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { positionSignals, traderMarks, type SignalMark, type NameBox } from "./trader-marks.ts";
import { registerIndicator, utils, type Chart } from "klinecharts";
import { drawnTag, PRICE_TAG_PX } from "./kline-model.ts";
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
  publish: (marks: SignalMark[]) => void;
  colors: Readonly<{ up: string; down: string; card: string; ink: string; family: string }>;
  /** The key levels (ATH, graduation, your entry) whose names sit at the plot's right edge, read at each draw. */
  keyNames?: () => readonly KeyName[];
  /** The value of the level under the pointer: only its name is drawn. Lines always are. */
  hovered?: () => number | null;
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

/** A level beyond the view points past the edge. The name and its axis value share one row. */
export function keyLevelName(y: number, height: number, name: Readonly<{ label: string; value: string }>, row = keyChipRows([y], height)[0]) {
  const arrow = y < 0 ? " ↑" : y > height ? " ↓" : "";
  return { y: row, text: name.label, value: name.value + arrow, pinned: Boolean(arrow) };
}

/** The box each key level's name chip covers at the plot's right edge, `width` wide. */
export function keyNameBoxes(names: readonly KeyName[], pixel: (value: number) => number, height: number, width: number, measure: (text: string) => number, tag: number | null = null): NameBox[] {
  const values = names.map(name => name.value);
  const pixels = values.map(pixel);
  const rows = keyChipRows(pixels, height, tag);
  return names.map((name, index) => {
    const right = width - KEY_NAME_INSET;
    const top = rows[index] - KEY_CHIP_HEIGHT / 2;
    return { top, bottom: top + KEY_CHIP_HEIGHT, left: right - Math.ceil(measure(name.label)) - 2 * KEY_CHIP_PAD, right };
  });
}

/** The key levels' name chips as the chart draws them now: every mark on the plot keeps clear of these. */
export function drawnNameBoxes(chart: Chart, names: readonly KeyName[], pixel: (value: number) => number, { width, height }: Readonly<{ width: number; height: number }>): NameBox[] {
  if (!names.length) return [];
  const { family } = chart.getStyles().yAxis.tickText;
  return keyNameBoxes(names, pixel, height, width, text => utils.calcTextWidth(text, KEY_CHIP_TEXT.size, KEY_CHIP_TEXT.weight, family), priceTagRow(chart, pixel, height));
}

/** The left end of the names in the rows from `top` to `bottom`, or null when there are none: what stands there ends before it. */
export function namesFrom(boxes: readonly NameBox[], top: number, bottom: number): number | null {
  const met = boxes.filter(box => box.bottom > top && box.top < bottom);
  return met.length ? Math.min(...met.map(box => box.left)) : null;
}

/** Points along every name a 20px label centred at `center` would cover, so the label keeps clear of it. */
export function nameBlocks(boxes: readonly NameBox[], center: number): number[] {
  return boxes.filter(box => box.bottom > center - 12 && box.top < center + 12)
    .flatMap(box => Array.from({ length: Math.ceil((box.right - box.left) / 4) + 1 }, (_, i) => Math.min(box.left + i * 4, box.right)));
}

/** Separate the labels without moving the actual prices. Merge only identical cohort levels. */
export function levelLabels(levels: readonly TradeLevel[], pixel: (price: number) => number, bottom: number) {
  const visible = levels.filter(level => !level.hideLine).map(level => ({ ...level, y: pixel(level.value), both: false, center: 0 }))
    .filter(({ y }) => y >= 0 && y <= bottom).sort((a, b) => a.y - b.y);
  const placed: typeof visible = [];
  for (const level of visible) {
    const shared = level.group && placed.find(other => other.group && other.value === level.value && other.side === level.side);
    if (shared) {
      shared.both = true;
      if (!level.dim) shared.dim = false;
    }
    else placed.push(level);
  }
  // Work up from the bottom after the forward pass, so a cluster at either edge fits.
  const capacity = Math.max(0, Math.floor((bottom - 31) / 23));
  const labeled = placed.slice(0, capacity);
  let next = 43;
  for (const level of labeled) {
    level.center = Math.max(next, level.y);
    next = level.center + 23;
  }
  next = bottom - 11;
  for (let i = labeled.length - 1; i >= 0; i--) {
    placed[i].center = Math.min(next, placed[i].center);
    next = placed[i].center - 23;
  }
  return placed;
}

/** First free stretch, keeping the right edge clear for the open candle. */
export function labelStart(width: number, labelWidth: number, bars: readonly number[], padding: number) {
  const last = width - 32 - labelWidth;
  let best = 4;
  let fewest = Infinity;
  let end = 0;
  for (let i = 0; i <= bars.length; i++) {
    const left = i === 0 ? 4 : Math.max(4, bars[i - 1] + padding);
    if (left > last) break;
    while (end < bars.length && bars[end] < left + labelWidth + padding) end++;
    if (end === i) return left;
    if (end - i < fewest) {
      best = left;
      fewest = end - i;
    }
  }
  return best;
}

function paintLines(ctx: CanvasRenderingContext2D, labels: ReturnType<typeof levelLabels>, width: number, colors: LevelStudy["colors"]) {
  ctx.setLineDash([4, 4]);
  ctx.globalAlpha = .35;
  ctx.lineWidth = 1;
  for (const { side, y, dim } of labels) {
    ctx.globalAlpha = dim ? .1 : .35;
    ctx.strokeStyle = side === "buy" ? colors.up : colors.down;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/** No price figures: the study can never squeeze the candles or expand a manual zoom. */
function prefixFor(both: boolean | undefined, group: string | undefined) {
  if (both) return "Both";
  return group ?? "Avg";
}

/** Only the pointed-at level's name is drawn (dimmed levels never are): the lines alone stay on the plot at rest. */
export function pointedLabels<T extends Readonly<{ y: number; dim?: boolean }>>(labels: readonly T[], pointed: number | null, pixel: (value: number) => number) {
  if (pointed === null) return [];
  const at = pixel(pointed);
  return labels.filter(label => !label.dim && Math.abs(label.y - at) <= 1);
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
      const labels = levelLabels(levels, value => yAxis.convertToPixel(value), bottom);
      const bars = chart.getDataList();
      const { realFrom, realTo } = chart.getVisibleRange();
      const padding = chart.getBarSpace().halfGapBar + 4;
      const positions = new Map<number, number>();
      const visible = [];
      for (let i = Math.max(0, realFrom); i < Math.min(realTo, bars.length); i++) {
        const bar = bars[i];
        const x = xAxis.convertToPixel(i);
        if ((bar.volume ?? 0) > 0) positions.set(bar.timestamp, x);
        visible.push({ x, high: yAxis.convertToPixel(bar.high), low: yAxis.convertToPixel(bar.low) });
      }
      const fills = traderMarks(levels, interval, positions, price => yAxis.convertToPixel(price), bottom, bounding.width);
      ctx.save();
      ctx.font = "600 11px " + colors.family;
      const names = drawnNameBoxes(chart, indicator.extendData.keyNames?.() ?? [], value => yAxis.convertToPixel(value), bounding);
      paintLines(ctx, labels, bounding.width, colors);
      const compact = bounding.width < 460;
      const marks = positionSignals(fills, visible, top, bottom, bounding.width, indicator.extendData.touch, names);
      publish(marks);
      for (const { x, y, stem, anchorX } of marks) {
        if (stem === undefined) continue;
        ctx.globalAlpha = .55;
        ctx.strokeStyle = colors.ink;
        ctx.beginPath();
        ctx.moveTo(anchorX ?? x, stem);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.font = "600 12px " + colors.family;
      ctx.textBaseline = "middle";
      let budget = compact ? 2 : 6;
      for (const { side, center, label, group, both, y } of pointedLabels(labels, indicator.extendData.hovered?.() ?? null, value => yAxis.convertToPixel(value))) {
        if (!center || !budget) continue;
        const color = side === "buy" ? colors.up : colors.down;
        const prefix = prefixFor(both, group);
        const text = prefix + " " + side + "  " + label;
        const width = Math.ceil(ctx.measureText(text).width) + 14;
        const blocked = visible.filter(bar => bar.high <= center + 12 && bar.low >= center - 12)
          .map(bar => bar.x).concat(marks.filter(mark => Math.abs(mark.y - center) < 24).flatMap(mark => [mark.x - 10, mark.x, mark.x + 10]), nameBlocks(names, center))
          .sort((a, b) => a - b);
        const left = labelStart(bounding.width, width, blocked, padding);
        const end = left + width;
        if (end > bounding.width - 32 || blocked.some(x => x > left - padding && x < end + padding)) continue;
        budget--;
        ctx.globalAlpha = .45;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(end + 10, y);
        ctx.lineTo(end, center);
        ctx.stroke();
        ctx.globalAlpha = .88;
        ctx.fillStyle = colors.card;
        ctx.fillRect(left, center - 10, width, 20);
        ctx.fillStyle = color;
        ctx.fillRect(left, center - 7, 2, 14);
        ctx.fillStyle = colors.ink;
        ctx.fillText(text, left + 7, center);
      }
      ctx.restore();
      return true;
    },
  });
}
