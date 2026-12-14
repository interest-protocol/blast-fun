type Chart = typeof import("./KLineCoinChart.tsx").default;
let loaded: Chart | undefined;

/** On accepted navigation only. Do not fetch history or load the chart for a row hover. */
export async function warmCoinChart() {
  if (loaded || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  try {
    loaded = (await import("./KLineCoinChart.tsx")).default;
  } catch {
    // The destination still has its ordinary dynamic import.
  }
}

// next/dynamic suspends once even for a resolved import. Retire this shortcut when a warm
// first navigation mounts the canvas in the page frame without the extra loading commit.
export function warmedCoinChart() {
  return loaded;
}
