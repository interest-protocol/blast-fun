/** Px between the Overlays button and its panel: past the price axis. The panel's own width, and its room to the window's edge. */
export const PANEL_OFFSET = 64, PANEL_WIDTH = 320, PANEL_EDGE = 13;

/**
 * Where the panel hangs. It stands beside the chart where there is room; on a tablet the chart ends at the window's edge,
 * so it opens over the chart's oldest candles, under the button's row, and the newest ones stay in view.
 */
export function panelAnchor(button: Pick<DOMRect, "x" | "y" | "width" | "height">, chart: Pick<DOMRect, "x"> | undefined, windowWidth: number) {
  const { x, y, width, height } = button;
  if (!chart || x + width + PANEL_OFFSET + PANEL_WIDTH + PANEL_EDGE <= windowWidth) return { x, y, width, height };
  return { x: Math.max(0, chart.x) + PANEL_EDGE - PANEL_OFFSET, y: y + height + 8, width: 0, height: 0 };
}

/** What the panel hangs on, read again whenever it is placed. */
export function overlaysAnchor() {
  let button: HTMLElement | null = null;
  return {
    /** The button's `ref`. */
    hangOn: (opener: HTMLElement | null) => { button = opener; },
    // The panel follows the button's own moves too, as when a notice comes in over the chart.
    get contextElement() { return button ?? undefined; },
    getBoundingClientRect: () => {
      const { x = 0, y = 0, width = 0, height = 0 } = button ? panelAnchor(button.getBoundingClientRect(), button.closest("[data-compact-chart]")?.getBoundingClientRect(), window.innerWidth) : {};
      return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
    },
  };
}
