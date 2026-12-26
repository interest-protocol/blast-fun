type Renderer = typeof import("./KLineCoinChart.tsx").default;

let ready: Renderer | undefined;

// Share the resolved module with the chart. Even an already fulfilled import
// suspends on the first render through next/dynamic.
export async function loadCoinRenderer() {
  const renderer = await import("./KLineCoinChart.tsx");
  ready = renderer.default;
  return renderer;
}

export function loadedCoinRenderer() {
  return ready;
}

export function warmCoinChart() {
  // Load the shared renderer only. History and route data still require a destination.
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
  void loadCoinRenderer().catch(() => undefined);
}
