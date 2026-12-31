import { registerOverlay, type Coordinate, type OverlayFigure } from "klinecharts";

/** A price alert's line, with its amount on the price axis. */
export const BLAST_ALERT = "blastPriceAlert";
/** The part of a set line that takes it away. */
export const ALERT_REMOVE = "remove";

/** `line` and its dark `text`; `chip` is the ground of a set line's name. */
export type AlertPaint = Readonly<{ line: string; chip: string; text: string; card: string; family: string }>;
/** `level` as the page says it. `draft`: the one being set, which a finger can hold; a set one wears its name. */
export type AlertLine = AlertPaint & Readonly<{ level: string; draft: boolean; touch: boolean }>;

/** Px either side of the line that take hold of it: a mouse's, and half a fingertip's 44. */
const REACH = { mouse: 6, touch: 22 };
/** The round grip in the middle of the line being set. */
const GRIP = 14;
/** Where a set line's name ends, px from the plot's right edge, clear of the + that follows the pointer there, and the room of its cross. */
const NAME = { right: 36, cross: 24 };

const band = (y: number, width: number, reach: number): OverlayFigure => ({
  type: "polygon", attrs: { coordinates: [{ x: 0, y: y - reach }, { x: width, y: y - reach }, { x: width, y: y + reach }, { x: 0, y: y + reach }] },
  styles: { style: "fill", color: "transparent" },
});

const chevron = (x: number, y: number, up: boolean, color: string): OverlayFigure => ({
  type: "line", attrs: { coordinates: [{ x: x - 4, y }, { x, y: y + (up ? -4 : 4) }, { x: x + 4, y }] }, styles: { style: "solid", size: 2, color }, ignoreEvent: true,
});

const text = (paint: AlertPaint, color: string, backgroundColor: string) => ({
  color, backgroundColor, family: paint.family, size: 12, weight: 600, borderSize: 0, borderRadius: 4, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4,
});

/** The line across the plot, and what stands on it. On a phone a set line is only looked at: a tap on it is the chart's. */
export function alertFigures(at: Coordinate | undefined, line: AlertLine | undefined, width: number): OverlayFigure[] {
  if (!at || !line) return [];
  const { y } = at, middle = width / 2;
  const stroke: OverlayFigure = { type: "line", attrs: { coordinates: [{ x: 0, y }, { x: width, y }] }, styles: { style: line.draft ? "solid" : "dashed", dashedValue: [3, 3], size: line.draft ? 2 : 1, color: line.line }, ignoreEvent: true };
  if (line.draft) return [
    band(y, width, line.touch ? REACH.touch : REACH.mouse), stroke,
    { type: "circle", attrs: { x: middle, y, r: GRIP }, styles: { style: "fill", color: line.line } },
    chevron(middle, y - 3, true, line.text), chevron(middle, y + 3, false, line.text),
  ];
  if (line.touch) return [stroke];
  const right = width - NAME.right;
  return [
    band(y, width, REACH.mouse), stroke,
    // Two chips side by side read as one. Under them the plot's ground, so no candle shows through the words.
    ...[{ x: right - NAME.cross, text: `Alert at ${line.level}`, key: undefined }, { x: right, text: "×", key: ALERT_REMOVE }].flatMap(({ x, text: said, key }) => [line.card, line.chip].map((ground, index): OverlayFigure => ({
      type: "text", key, attrs: { x, y, text: said, align: "right", baseline: "middle", ...(key && { width: NAME.cross }) }, styles: { ...text(line, line.line, ground), ...(key && { paddingLeft: 8, paddingRight: 8 }) }, ...(index === 0 && { ignoreEvent: true }),
    }))),
  ];
}

/** From the plot's edge to the middle of the chip that points past it. */
const EDGE = 12;

/** Set lines beyond the view: the nearest one's amount at that edge, with how many more there are. Null when `value` is not that one. */
export function beyondText(line: AlertLine, value: number, above: boolean, others: readonly number[]): string | null {
  if (others.some((other) => above ? other < value : other > value)) return null;
  const more = others.length ? ` and ${others.length} more` : "";
  return `Alert at ${line.level}${more} ${above ? "↑" : "↓"}`;
}

/** In the middle: the key levels' names stand at either end of the plot. */
const beyondFigures = (line: AlertLine, said: string, y: number, width: number): OverlayFigure[] => [line.card, line.chip].map((ground) => ({
  type: "text", attrs: { x: width / 2, y, text: said, align: "center", baseline: "middle" }, styles: text(line, line.line, ground), ignoreEvent: true,
}));

let registered = false;
/** The overlay of a price alert, once per page. */
export function registerAlerts() {
  if (registered) return;
  registered = true;
  registerOverlay<AlertLine>({
    name: BLAST_ALERT, totalStep: 2, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, overlay, coordinates: [at], bounding, yAxis }) => {
      const line = overlay.extendData, value = overlay.points[0]?.value;
      if (!at || !line || line.draft || value === undefined || !yAxis || (at.y >= 0 && at.y <= bounding.height)) return alertFigures(at, line, bounding.width);
      const above = at.y < 0;
      const others = chart.getOverlays({ name: BLAST_ALERT }).flatMap((other) => {
        const its = other.points[0]?.value;
        if (other.id === overlay.id || its === undefined || (other.extendData as AlertLine | undefined)?.draft) return [];
        const y = yAxis.convertToPixel(its);
        return (above ? y < 0 : y > bounding.height) ? [its] : [];
      });
      const said = beyondText(line, value, above, others);
      return said === null ? [] : beyondFigures(line, said, above ? EDGE : bounding.height - EDGE, bounding.width);
    },
    createYAxisFigures: ({ overlay, coordinates: [at], bounding, yAxis }) => {
      const line = overlay.extendData;
      if (!at || !line || at.y < 0 || at.y > bounding.height) return [];
      const fromZero = yAxis?.isFromZero() ?? false;
      return [{ type: "text", attrs: { x: fromZero ? 0 : bounding.width, y: at.y, text: line.level, align: fromZero ? "left" : "right", baseline: "middle" }, styles: { ...text(line, line.text, line.line), borderRadius: 0 }, ignoreEvent: true }];
    },
  });
}
