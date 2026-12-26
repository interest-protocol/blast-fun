import type { CoinCatalog, MoneyNumbers } from "./coin-catalog.ts";

type CoinCatalogSlot = {
  /** The list in use. `source` is its rows as JSON. `partial`: wrong coins were left out of it. */
  held?: Readonly<{ source: string; catalog: CoinCatalog; numbers: MoneyNumbers | undefined; partial: boolean }>;
  /**
   * For the browser, whose list stands in the page itself. Its code may start before that part of the page has arrived,
   * so this is asked at the first coin, and again until it answers rows instead of null.
   */
  read?: () => unknown;
};

const KEY = Symbol.for("blast.coin-catalog");

/**
 * Where a process keeps its coin list. On globalThis: Next.js loads a module once per bundle layer, and a list one layer
 * has read must be there for the others. In a file of its own, so a page without coins need not load the catalog's code.
 */
export const coinCatalogSlot: CoinCatalogSlot = ((globalThis as { [KEY]?: CoinCatalogSlot })[KEY] ??= {});
