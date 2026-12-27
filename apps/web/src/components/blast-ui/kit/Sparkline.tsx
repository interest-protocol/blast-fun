import { sparkPaths } from "./sparkline-data.ts";

/**
 * Where the line sits, which sets its class and size:
 * - `row`: before the figures in a desktop list row (`lr-spark`, 64 x 24).
 * - `phone-row`: beside the market cap in a phone list row (46 x 16, sized by the row).
 * - `table`: a desktop Trending table cell (96 x 28); `table-s` the narrower one (80 x 24).
 * - `card`: across the foot of a grid card's picture (`gc-sp`), sized by kit.css.
 * - `card-body`: the chart below a grid card’s figures, sized by its wrapper.
 * - `image`: across the foot of a list picture (`.lg-img`), sized by kit.css.
 * - `posts`: a Posts coin chip (`hp-sp`, 64 x 24 from kit.css, hidden on narrow screens).
 * `image` sits inside a picture already hidden from assistive tech; `card` hides itself, since the
 * desktop card's picture also holds its buy and sell buttons.
 */
export type SparkForm = "row" | "phone-row" | "table" | "table-s" | "card" | "card-body" | "image" | "posts";

const FORMS: Readonly<Record<SparkForm, Readonly<{ className: string; width?: number; height?: number; hidden: boolean }>>> = {
  row: { className: "k-spark lr-spark", width: 64, height: 24, hidden: true },
  "phone-row": { className: "k-spark", width: 46, height: 16, hidden: true },
  table: { className: "k-spark", width: 96, height: 28, hidden: true },
  "table-s": { className: "k-spark", width: 80, height: 24, hidden: true },
  card: { className: "k-spark gc-sp", hidden: true },
  "card-body": { className: "k-spark", hidden: true },
  image: { className: "k-spark", hidden: false },
  posts: { className: "k-spark hp-sp", hidden: true },
};

export type SparklineProps = Readonly<{
  /** The prices or market caps over the window, oldest first; two or more. The last is the live figure. */
  values: readonly number[];
  form: SparkForm;
  /**
   * The change shown beside the line, which sets its colour so the two never disagree: a +0.1%
   * beside a line that ends lower is still green. Without it the line colours itself, end against start.
   */
  trend?: "up" | "down" | "flat";
}>;

/**
 * A coin's small price line (`k-spark`): muted at rest, green or red as the change beside it (`trend`),
 * else as it ended against where it started, with a soft fill under it. The fills are gradients from `KitDefs`.
 */
export function Sparkline({ values, form, trend: shown }: SparklineProps) {
  const { line, area, trend: drawn } = sparkPaths(values);
  const trend = shown ?? drawn;
  const { className, width, height, hidden } = FORMS[form];
  return (
    <svg aria-hidden={hidden || undefined} className={className} data-trend={trend} height={height}
      preserveAspectRatio="none" viewBox="0 0 100 30" width={width}>
      {/* kit.css paints the area by trend; the Posts chip's template has no fill of its own. */}
      <path className="ar" d={area} fill={form === "posts" ? undefined : "url(#k-sf)"} />
      <path className="ln" d={line} />
    </svg>
  );
}
