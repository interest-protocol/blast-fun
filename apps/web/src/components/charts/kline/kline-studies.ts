import { axisUnit, fromLog, fromPercent, percentText, scaledAxis, toLog, toPercent } from "./price-scale.ts";
import { BLAST_PRICE_NOW, KEY_CHIP_PAD, KEY_CHIP_TEXT, drawnNameBox, keyChipRows, keyLevelName, priceTagRow, registerLevelStudy } from "./level-study.ts";
import { registerIndicator, registerOverlay, registerYAxis, type Chart } from "klinecharts";
import { MINUS } from "@blast/core/web/format.ts";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import { connects } from "./candle-bars.ts";
import { capText, graduationLabelX, momentLabelX, floorBarHeight, FLOOR_VOLUME_SHARE, priceParts } from "./kline-model.ts";

export const BLAST_CONTINUITY = "blastContinuity";
export const BLAST_GRADUATION = "blastGraduation";
/** The candle of a trade the viewer pressed in the list. */
export const BLAST_MOMENT = "blastMoment";
export const BLAST_KEY_LEVEL = "blastKeyLevel";
/** The plotted levels and the index of the chip this overlay draws. */
export type KeyLevelText = Readonly<{ label: string; value: string; index: number; levels: readonly number[] }>;
export const BLAST_FLOOR_VOLUME = "blastFloorVolume";
/** The price axis in USD market cap: keep enough precision for the last-price mark to agree with nearby ticks. */
export const BLAST_MARKET_CAP_AXIS = "blastMarketCap";
/** Per-token USD price with the same precision as the regular price axis. */
export const BLAST_USD_PRICE_AXIS = "blastUsdPrice";
/** Text styles for a label drawn straight on the plot, in the axis colour. */
function plainText(chart: Chart) {
  const { color, family } = chart.getStyles().yAxis.tickText;
  return { color, family, size: 11, backgroundColor: "transparent", borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 };
}

/** A key level's chip, on the name and the axis alike: the price axis's own chip colours, 11px semibold, 16px tall. */
function chipText(chart: Chart) {
  const styles = chart.getStyles();
  return { ...plainText(chart), ...KEY_CHIP_TEXT, color: styles.overlay.text.color, backgroundColor: styles.yAxis.tickText.color,
    paddingLeft: KEY_CHIP_PAD, paddingRight: KEY_CHIP_PAD, paddingTop: 2, paddingBottom: 2, borderRadius: 0 };
}

/** Where a key level's chips go, counting the other levels pinned at each edge. */
function keyLevelChip(chart: Chart, y: number, height: number, text: KeyLevelText, yAxis: { convertToPixel: (value: number) => number } | null | undefined) {
  const pixel = (value: number) => yAxis?.convertToPixel(value) ?? 0;
  const rows = yAxis && keyChipRows(text.levels.map(pixel), height, priceTagRow(chart, pixel, height));
  return keyLevelName(y, height, text, rows?.[text.index]);
}

/** Live follows the last execution (`move`). Other intervals compare with the newest candle's own `open`, never an averaged one. */
export type PriceNow = Readonly<{ move?: "up" | "down" | "flat" | null; open?: number }>;

function priceNowColor(chart: Chart, now: number, { move, open = now }: PriceNow) {
  const { upColor, downColor, noChangeColor } = chart.getStyles().candle.priceMark.last;
  if (move !== undefined) return move === "up" ? upColor : move === "down" ? downColor : noChangeColor;
  if (now === open) return noChangeColor;
  return now > open ? upColor : downColor;
}

let registered = false;

/** The floor volume bars' colours, by the bar's direction. */
export type FloorVolumeColors = Readonly<{ up: string; down: string; flat: string }>;

/** Registers the graduation marker and the floor volume bars once per page. */
export function registerStudies() {
  if (registered) return;
  registered = true;
  registerLevelStudy();

  // The time scale compresses inactive buckets. Join only separated prices, behind the
  // candles, without changing either fill, manufacturing volume or crossing graduation.
  registerIndicator<unknown, unknown, number | undefined>({
    name: BLAST_CONTINUITY,
    precision: 16,
    figures: [],
    calc: () => [],
    createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }),
    draw: ({ ctx, chart, indicator, xAxis, yAxis }) => {
      const bars = chart.getDataList();
      const { realFrom, realTo } = chart.getVisibleRange();
      const migration = indicator.extendData;
      ctx.save();
      const { upColor, downColor, noChangeColor } = chart.getStyles().candle.priceMark.last;
      ctx.globalAlpha = .75;
      ctx.lineWidth = chart.getBarSpace().bar >= 5 ? 1.5 : 1;
      for (let i = Math.max(1, realFrom); i < Math.min(realTo, bars.length); i++) {
        const before = bars[i - 1];
        const after = bars[i];
        if (!before || !after || before.timestamp === migration || !connects(before, after)) continue;
        if (before.high >= after.low && before.low <= after.high && before.high !== before.low && after.high !== after.low) continue;
        if (!before.volume || !after.volume) continue;
        ctx.strokeStyle = after.open > before.close ? upColor : after.open < before.close ? downColor : noChangeColor;
        ctx.beginPath();
        ctx.moveTo(xAxis.convertToPixel(i - 1), yAxis.convertToPixel(before.close));
        ctx.lineTo(xAxis.convertToPixel(i), yAxis.convertToPixel(after.open));
        ctx.stroke();
      }
      ctx.restore();
      return true;
    },
  });

  // A phone's volume: faint bars on the price pane's floor, each its share of the tallest bar in view, up to
  // FLOOR_VOLUME_SHARE of the pane. It has no figures, so it never widens the price axis; the price pane's
  // bottom gap keeps the candles above the bars. Drawn here (`draw` returns true), so the library adds nothing.
  // The price axis takes the fewest decimals of the price and its pane's indicators (YAxisImp.createRangeImp),
  // so the bars claim the most (16, kline-model `pricePrecision`) and leave the price's own.
  registerIndicator<unknown, unknown, FloorVolumeColors>({
    name: BLAST_FLOOR_VOLUME,
    precision: 16,
    figures: [],
    calc: (dataList) => dataList.map(() => ({})),
    createTooltipDataSource: () => ({ name: "", calcParamsText: "", features: [], legends: [] }),
    draw: ({ ctx, chart, indicator, bounding, xAxis }) => {
      const bars = chart.getDataList();
      // realFrom/realTo bound the bars on screen, padded by one each side (StoreImp._adjustVisibleRange), so keep only
      // bars whose rectangle reaches into the plot: an offscreen spike must not set the scale.
      const { realFrom, realTo } = chart.getVisibleRange();
      const { gapBar, halfGapBar } = chart.getBarSpace();
      const width = Math.max(1, gapBar);
      const shown: Array<{ bar: (typeof bars)[number]; x: number }> = [];
      for (let index = Math.max(0, realFrom); index < Math.min(bars.length, realTo); index++) {
        const bar = bars[index];
        const x = xAxis.convertToPixel(index) - halfGapBar;
        if (bar && x + width > 0 && x < bounding.width) shown.push({ bar, x });
      }
      const tallest = shown.reduce((most, { bar }) => Math.max(most, bar.volume ?? 0), 0);
      if (!(tallest > 0)) return true;
      const band = bounding.height * FLOOR_VOLUME_SHARE;
      const colors = indicator.extendData;
      for (const { bar, x } of shown) {
        const height = floorBarHeight(bar.volume, tallest, band);
        if (!height) continue;
        ctx.fillStyle = bar.close > bar.open ? colors.up : bar.close < bar.open ? colors.down : colors.flat;
        ctx.fillRect(x, bounding.height - height, width, height);
      }
      return true;
    },
  });

  // The price now: the library's own last-price line and tag, but at the overlay's value. The library can only mark the
  // last candle's close, and a candle that closed days ago keeps what it traded at.
  registerOverlay<PriceNow>({
    name: BLAST_PRICE_NOW,
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, overlay, bounding, yAxis }) => {
      const now = overlay.points[0]?.value;
      if (now === undefined || !yAxis) return [];
      const at = yAxis.convertToPixel(now), y = yAxis.convertToNicePixel(now);
      const { move } = overlay.extendData;
      const color = priceNowColor(chart, now, overlay.extendData);
      // On an axis the viewer moved, the price can be past an edge. An arrow says where: a line there would be at another price.
      if (at < 0 || at > bounding.height) return [{ type: "text", attrs: { x: bounding.width - 2, y, text: at < 0 ? "\u2191" : "\u2193", align: "right", baseline: "middle" },
        styles: { ...plainText(chart), color }, ignoreEvent: true }];
      const line = { type: "line", attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] }, styles: { ...chart.getStyles().candle.priceMark.last.line, color }, ignoreEvent: true };
      if (move !== "up" && move !== "down") return [line];
      return [line, { type: "text", attrs: { x: bounding.width - 2, y, text: move === "up" ? "▲" : "▼", align: "right", baseline: "middle" },
        styles: { ...plainText(chart), color }, ignoreEvent: true }];
    },
    createYAxisFigures: ({ chart, overlay, bounding, yAxis }) => {
      const now = overlay.points[0]?.value;
      if (now === undefined || !yAxis) return [];
      const text = chart.getDecimalFold().format(chart.getThousandsSeparator().format(unitText(yAxis.name, now, chart.getSymbol()?.pricePrecision ?? 2)));
      const fromZero = yAxis.isFromZero();
      return [{ type: "text", attrs: { x: fromZero ? 0 : bounding.width, y: yAxis.convertToNicePixel(now), text, align: fromZero ? "left" : "right", baseline: "middle" },
        styles: { ...chart.getStyles().candle.priceMark.last.text, backgroundColor: priceNowColor(chart, now, overlay.extendData) }, ignoreEvent: true }];
    },
  });

  // A reference price (ATH, graduation, your entry): a quiet dashed line, and two chips that read as one at the plot's
  // right edge: its name against its value on the price axis. Overlays never widen the price scale, so a level outside
  // the view is pinned to the edge it lies beyond, with an arrow, instead of squeezing the candles to fit it. The chips
  // keep clear of the bar readout in the top left corner. A name that would cover the newest candles stands
  // at the plot's left edge instead (`clearOfCandles`).
  registerOverlay<KeyLevelText>({
    name: BLAST_KEY_LEVEL,
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      const y = coordinates[0]?.y;
      const text = overlay.extendData;
      if (y === undefined || !text) return [];
      const at = keyLevelChip(chart, y, bounding.height, text, yAxis);
      const name = { type: "text", attrs: { x: drawnNameBox(chart, at, value => yAxis?.convertToPixel(value) ?? 0, bounding.width).left, y: at.y, text: at.text, align: "left", baseline: "middle" }, styles: chipText(chart), ignoreEvent: true };
      if (at.pinned) return [name];
      const { color } = chart.getStyles().yAxis.tickText;
      return [{ type: "line", attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] }, styles: { color, style: "dashed", dashedValue: [2, 4] }, ignoreEvent: true }, name];
    },
    createYAxisFigures: ({ chart, overlay, coordinates, bounding, yAxis }) => {
      const y = coordinates[0]?.y;
      const text = overlay.extendData;
      if (y === undefined || !text) return [];
      const at = keyLevelChip(chart, y, bounding.height, text, yAxis);
      const fromZero = yAxis?.isFromZero() ?? false;
      return [{ type: "text", attrs: { x: fromZero ? 0 : bounding.width, y: at.y, text: at.value, align: fromZero ? "left" : "right", baseline: "middle" },
        styles: { ...chipText(chart), paddingLeft: 3, paddingRight: 3 }, ignoreEvent: true }];
    },
  });

  // An event's candle: where the coin graduated, or a trade picked from the list.
  for (const name of [BLAST_GRADUATION, BLAST_MOMENT]) registerOverlay({
    name,
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, coordinates, bounding }) => {
      const x = coordinates[0]?.x;
      if (x === undefined || x < 0 || x > bounding.width) return [];
      const { color } = chart.getStyles().yAxis.tickText;
      return [{ type: "line", attrs: { coordinates: [{ x, y: 0 }, { x, y: bounding.height }] }, styles: { color, style: "dashed", dashedValue: [3, 3] }, ignoreEvent: true }];
    },
    // The event's name sits on the time axis, as charting apps mark events, clear of the candles, price marks and legends.
    // Near either edge the chip slides inward, so it is never cut.
    createXAxisFigures: ({ chart, coordinates, bounding, xAxis, overlay }) => {
      const x = coordinates[0]?.x;
      if (x === undefined || x < 0 || x > bounding.width) return [];
      const styles = chart.getStyles();
      const at = (name === BLAST_MOMENT ? momentLabelX : graduationLabelX)(x, bounding.width, xAxis?.getTicks() ?? []);
      if (at === null) return [];
      return [{ type: "text", attrs: { x: at, y: 4, text: typeof overlay.extendData === "string" ? overlay.extendData : "Graduated", align: "center", baseline: "top" }, styles: { ...plainText(chart), color: styles.overlay.text.color, backgroundColor: styles.yAxis.tickText.color, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, borderRadius: 0 }, ignoreEvent: true }];
    },
  });
}

const compactCap = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 5, style: "currency", currency: "USD" });
/** Apply the same rounding to Low, High and the tag so Last stays inside the printed range. */
export function marketCapLabel(value: number) {
  return value >= 1_000 ? compactCap.format(value) : value > 0 ? readableUsd(numberDecimal(value)) : capText(value);
}

/**
 * A figure the library writes in full, as the market cap's tag writes its own: "6,343,495" is $6.3435M. Null under a
 * thousand, where RSI and small volumes are, and for text that is no plain number.
 */
export function longCapText(text: string): string | null {
  const value = Number(text.replaceAll(",", ""));
  if (!(Math.abs(value) >= 1_000)) return null;
  return (value < 0 ? MINUS : "") + marketCapLabel(Math.abs(value));
}

let priceAxesRegistered = false;

/** Dollar formats for the last-value tag and crosshair. Market cap ticks get their own precision in createTicks. */
export function registerPriceAxes() {
  if (priceAxesRegistered) return;
  priceAxesRegistered = true;
  for (const unit of [BLAST_MARKET_CAP_AXIS, BLAST_USD_PRICE_AXIS, "normal"]) {
    const displayValueToText = (value: number, precision: number) => unitText(unit, value, precision);
    if (unit !== "normal") registerYAxis({ name: unit, displayValueToText });
    registerYAxis({
      name: scaledAxis(unit, "log"), displayValueToText, minSpan: () => 1e-6,
      valueToRealValue: toLog, displayValueToRealValue: toLog, realValueToValue: fromLog, realValueToDisplayValue: fromLog,
    });
    registerYAxis({
      name: scaledAxis(unit, "percent"), displayValueToText: percentText, minSpan: () => .01,
      valueToRealValue: (value, { range }) => toPercent(value, range), realValueToValue: (real, { range }) => fromPercent(real, range),
    });
  }
}

/** A log axis reaches prices far under the ones in view. Written in their decimals, those would read zero. */
const finePrecision = (axis: string, value: number, precision: number) =>
  axis.endsWith(":log") && value > 0 && value < 10 ** -precision ? Math.min(60, 1 - Math.floor(Math.log10(value))) : precision;

/** A price or market cap in its axis's unit, whatever the scale: the price now reads as itself on a percent axis too. */
export function unitText(axis: string, value: number, wanted: number): string {
  const unit = axisUnit(axis), precision = finePrecision(axis, value, wanted);
  if (unit === BLAST_MARKET_CAP_AXIS) return marketCapLabel(value);
  return unit === BLAST_USD_PRICE_AXIS ? `${value < 0 ? MINUS : ""}$${priceParts(Math.abs(value), precision).text}` : priceParts(value, precision).text;
}
