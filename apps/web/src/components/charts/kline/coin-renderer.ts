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
