/** The page colours a chart draws with, and the chart's own copy of each: the stylesheet gives the copy a light value where a page sets none. */
export const CHART_COLORS: ReadonlyMap<string, string> = new Map([
  ["--up", "--chart-up"],
  ["--down", "--chart-down"],
  ["--pink", "--chart-pink"],
  ["--pink-ink", "--chart-pink-ink"],
  ["--muted", "--chart-muted"],
  ["--faint", "--chart-faint"],
  ["--hair", "--chart-hair"],
]);

/** The colour a page token stands for on the chart's canvas. */
export function readChartColor(css: Pick<CSSStyleDeclaration, "color" | "getPropertyValue">, token: string): string {
  return css.getPropertyValue(CHART_COLORS.get(token) ?? token).trim() || css.color;
}
