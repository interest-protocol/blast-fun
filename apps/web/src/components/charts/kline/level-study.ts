import type { CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { positionSignals, traderMarks, type SignalMark } from "./trader-marks.ts";
import { registerIndicator } from "klinecharts";
import type { TradeLevel } from "./trade-levels.ts";

export const BLAST_LEVELS = "blastLargeTrades";
export type LevelStudy = Readonly<{
  levels: readonly TradeLevel[];
  interval: CandleInterval;
  floor: number;
  top: number;
  touch: boolean;
  publish: (marks: SignalMark[]) => void;
  colors: Readonly<{ up: string; down: string; card: string; ink: string; family: string }>;
  /** The key levels (ATH, graduation, your entry) whose names sit at the plot's left edge, read at each draw. */
  keyNames?: () => readonly KeyName[];
  /** The value of the level under the pointer: only its name is drawn. Lines always are. */
  hovered?: () => number | null;
}>;

/** A key level's line value on the price axis, its name and its formatted value. */
export type KeyName = Readonly<{ value: number; label: string; text: string }>;
type NameBox = Readonly<{ top: number; bottom: number; right: number }>;

type Sides = Readonly<{ above: number; below: number }>;

/**
 * Where a key level's name sits: just over its line, under it near the top, or pinned to the edge the level lies
 * beyond with its value and an arrow. `beyond` counts the levels further out on each side, so pinned names stack a
 * row apart; `pinned` counts the names pinned at each edge, so a name on screen keeps clear of their rows.
 */
export function keyLevelName(y: number, height: number, name: Readonly<{ label: string; value: string }>, beyond: Sides = NONE, pinned: Sides = NONE) {
  if (y < 0) return { y: 4 + beyond.above * KEY_NAME_ROW, baseline: "top" as const, text: `${name.label} ${name.value} ↑` };
  if (y > height) return { y: height - 4 - beyond.below * KEY_NAME_ROW, baseline: "bottom" as const, text: `${name.label} ${name.value} ↓` };
  const topRows = pinned.above ? 4 + pinned.above * KEY_NAME_ROW : 1;
  if (y - 15 < topRows) return { y: y + 3, baseline: "top" as const, text: name.label };
  const bottomRows = height - 4 - pinned.below * KEY_NAME_ROW;
  return { y: pinned.below ? Math.min(y - 3, bottomRows - 1) : y - 3, baseline: "bottom" as const, text: name.label };
}

const KEY_NAME_ROW = 13;
const NONE: Sides = { above: 0, below: 0 };

/**
 * How many other key levels sit further out than this one, on each side. Every level past the top edge is pinned
 * there, so the higher ones take the rows above it and the names stack instead of drawing over each other.
 */
export function keyLevelsBeyond(values: readonly number[], index: number): Sides {
  const value = values[index];
  const outer = (other: number, i: number, up: boolean) => i !== index && ((up ? other > value : other < value) || (other === value && i < index));
  return { above: values.filter((other, i) => outer(other, i, true)).length, below: values.filter((other, i) => outer(other, i, false)).length };
}

/** How many key level names are pinned to the top and bottom edges, from their line positions in pixels. */
export function keyLevelsPinned(pixels: readonly number[], height: number): Sides {
  return { above: pixels.filter(y => y < 0).length, below: pixels.filter(y => y > height).length };
}

/** The box each key level's 10px name covers at the plot's left edge. */
export function keyNameBoxes(names: readonly KeyName[], pixel: (value: number) => number, height: number, measure: (text: string) => number): NameBox[] {
  const values = names.map(name => name.value);
  const pixels = values.map(pixel);
  const pinned = keyLevelsPinned(pixels, height);
  return names.map((name, index) => {
    const at = keyLevelName(pixels[index], height, { label: name.label, value: name.text }, keyLevelsBeyond(values, index), pinned);
    const top = at.baseline === "top" ? at.y : at.y - 12;
    return { top, bottom: top + 12, right: 4 + Math.ceil(measure(at.text)) };
  });
}

/** Points along every name a 20px label centred at `center` would cover, so the label starts after it. */
export function nameBlocks(boxes: readonly NameBox[], center: number): number[] {
  return boxes.filter(box => box.bottom > center - 12 && box.top < center + 12)
    .flatMap(box => Array.from({ length: Math.ceil(box.right / 4) + 1 }, (_, i) => Math.min(i * 4, box.right)));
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
      ctx.font = "10px " + colors.family;
      const names = keyNameBoxes(indicator.extendData.keyNames?.() ?? [], value => yAxis.convertToPixel(value), bounding.height, text => ctx.measureText(text).width);
      paintLines(ctx, labels, bounding.width, colors);
      const compact = bounding.width < 460;
      const marks = positionSignals(fills, visible, top, bottom, bounding.width, indicator.extendData.touch);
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
