/** The trade path of every coin in a pool. Its code is not part of a page's first load. */
export function loadAggregator() {
  return import("./SwapAggregator.tsx");
}

/** Ordinary swaps are the common press: their code is here before it, once the page has settled. */
export function warmAggregator() {
  loadAggregator().catch(() => undefined);
}
