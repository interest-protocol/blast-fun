/** The list and its prices bring the chain client, so they are no part of a page's first load. */
export function loadSellAllPanel() {
  return import("./SellAllPanel.tsx");
}

/** Its code is here before the press: once the coins it sells are on screen. */
export function warmSellAll(): void {
  loadSellAllPanel().catch(() => undefined);
}
