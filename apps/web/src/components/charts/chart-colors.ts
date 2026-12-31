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

type Channels = readonly [number, number, number];

/** A computed colour's red, green and blue, 0 to 255: `rgb(…)`, or the `color(srgb …)` a mixed colour comes back as. Null for anything else. */
export function channels(color: string): Channels | null {
  const mixed = /^color\(srgb /.test(color);
  if (!mixed && !color.startsWith("rgb")) return null;
  const [r, g, b] = (color.match(/[\d.]+(?:e-?\d+)?/g) ?? []).map((part) => Number(part) * (mixed ? 255 : 1));
  return r === undefined || g === undefined || b === undefined ? null : [r, g, b];
}

const light = (color: Channels) => color.map((part) => part / 255)
  .map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
  .reduce((sum, part, index) => sum + part * [.2126, .7152, .0722][index]!, 0);

/** WCAG contrast between two colours. */
export function contrastOf(a: Channels, b: Channels): number {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high! + .05) / (low! + .05);
}

/** The grid's contrast with what is behind it, in every theme: seen when looked for, never beside a price line. */
export const GRID_CONTRAST = 1.15;

/** The theme's text colour mixed into the ground until it stands `GRID_CONTRAST` from it. */
export function gridOn(ground: Channels, ink: Channels): string {
  const mix = (share: number) => ground.map((part, index) => Math.round(part + (ink[index]! - part) * share)) as unknown as Channels;
  let from = 0, to = 1;
  for (let step = 0; step < 12; step += 1) {
    const share = (from + to) / 2;
    if (contrastOf(mix(share), ground) < GRID_CONTRAST) from = share; else to = share;
  }
  return `#${mix(to).map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

/** What is painted behind `element`: the nearest solid background, or the page's. */
export function groundOf(element: HTMLElement): string {
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    const { backgroundColor } = getComputedStyle(at);
    if (channels(backgroundColor) && !/^rgba\(|\//.test(backgroundColor)) return backgroundColor;
  }
  return tokenColors(element, { ground: "--bg" }).ground;
}

/** The page's tokens resolved to colours a canvas can use. */
export function tokenColors<Name extends string>(element: HTMLElement, tokens: Readonly<Record<Name, string>>): Record<Name, string> {
  const probe = document.createElement("span");
  element.append(probe);
  const colors = Object.fromEntries(Object.entries<string>(tokens).map(([name, token]) => {
    probe.style.color = `var(${token})`;
    return [name, getComputedStyle(probe).color];
  }));
  probe.remove();
  return colors as Record<Name, string>;
}

/** The colour of a chart's grid, axis lines and ticks: one strength in every theme, a new one included. */
export function gridColor(element: HTMLElement): string {
  const ground = channels(groundOf(element)), ink = channels(tokenColors(element, { ink: "--ink" }).ink);
  return ground && ink ? gridOn(ground, ink) : "transparent";
}
