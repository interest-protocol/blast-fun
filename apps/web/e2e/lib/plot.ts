import type { JSHandle, Locator } from "playwright-core";

type Point = { timestamp?: number; value: number };
/** What a test asks of the drawn chart. */
export type DrawnChart = {
  convertToPixel(points: Point[], at: object): { x?: number; y?: number }[]; convertFromPixel(points: object[], at: object): { value?: number }[];
  getDataList(): { timestamp: number; high: number; low: number }[]; getVisibleRange(): { from: number; to: number }; getBarSpace(): object; scrollByDistance(px: number): void;
};

/** The chart draws on a canvas and hands its instance to nobody, so it is read from the component that holds it. */
export const drawnChart = (plot: Locator): Promise<JSHandle<DrawnChart>> => plot.evaluateHandle((element) => {
  type Fiber = { return: Fiber | null; memoizedState: unknown };
  type Hook = { memoizedState?: { current?: Partial<DrawnChart> | null } | null; next?: Hook | null };
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"))!;
  for (let fiber: Fiber | null = (element as unknown as Record<string, Fiber>)[key]!; fiber; fiber = fiber.return) {
    for (let hook = fiber.memoizedState as Hook | null | undefined; hook && typeof hook === "object"; hook = hook.next) {
      if (typeof hook.memoizedState?.current?.convertToPixel === "function") return hook.memoizedState.current as DrawnChart;
    }
  }
  throw new Error("no chart instance found under the plot");
});

/** How far under the plot's top edge its highest visible candle begins, in px. */
export async function topGap(plot: Locator): Promise<number> {
  const chart = await drawnChart(plot);
  return chart.evaluate((drawn) => {
    const { from, to } = drawn.getVisibleRange();
    const highs = drawn.getDataList().slice(Math.max(0, from), to).map(({ timestamp, high }) => ({ timestamp, value: high }));
    return Math.min(...drawn.convertToPixel(highs, { paneId: "candle_pane" }).map(({ y }) => y ?? Infinity));
  });
}
