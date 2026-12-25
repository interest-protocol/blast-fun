import { coreCoin, type ListedCoin } from "../coins/coin-catalog.ts";

/** What a search result is ranked by. `verified`: the search service says its team was checked. */
export type RankedCoin = Readonly<{ symbol: string; name: string; coinType: string; verified?: boolean }>;

/** Ours: how many of the other catalog coins stand above the launches, so a short term is not a page of them. */
const CATALOG_ABOVE_LAUNCHES = 2;

/**
 * A search's order, the same on the server and in the browser. Anyone can launch a coin with a known ticker, and
 * Enter opens the first row, so real coins lead: the ones in our catalog and the ones that wear a check.
 *
 * 1. A real coin whose ticker or name is the term; failing that, the first real one that starts with it.
 * 2. A launch whose ticker is the term, unless it copies a real coin's.
 * 3. The launches with a verified team and the catalog coins of `leadsLaunches`, then two more from the catalog.
 * 4. The launches, then what is left of the catalog. A copy still brings the coin it copies above it.
 *
 * Within each, coins keep the order given: launches by 24-hour volume, catalog coins as the catalog lists them,
 * because we do not count most of their trading. So volume never lifts a copy over the real coin.
 */
export function realCoinsFirst<Coin>(coins: readonly Coin[], term: string, read: (coin: Coin) => RankedCoin): Coin[] {
  if (!term) return [...coins];
  const rows = coins.map((coin) => {
    const { symbol, name, coinType, verified = false } = read(coin);
    const ticker = symbol.toLowerCase();
    const texts = [ticker, name.toLowerCase()];
    const listed = coreCoin(coinType);
    return {
      coin, ticker,
      leads: listed ? leadsLaunches(listed) : verified,
      real: verified || listed !== undefined,
      full: texts.includes(term),
      starts: texts.some((text) => text.startsWith(term)),
    };
  });
  const real = rows.filter((row) => row.real);
  const launches = rows.filter((row) => !row.real);
  const originalsOf = (ticker: string) => real.filter((row) => row.ticker === ticker);

  const full = real.filter((row) => row.full);
  const lead = full.length ? full : real.filter((row) => row.starts).slice(0, 1);
  const ordered = new Set(lead);
  const add = (more: readonly (typeof rows)[number][]) => more.forEach((row) => ordered.add(row));
  if (!originalsOf(term).length) add(launches.filter((row) => row.ticker === term));
  add(real.filter((row) => row.leads));
  add(real.filter((row) => !ordered.has(row)).slice(0, CATALOG_ABOVE_LAUNCHES));
  for (const launch of launches) add([...originalsOf(launch.ticker), launch]);
  add(real);
  return [...ordered].map((row) => row.coin);
}

/**
 * The catalog coins people look for here by name: Blast's own first launches with a verified team, and the verified
 * communities. On any other catalog coin a check alone lifts nothing, or they would push every launch off the page.
 */
export function leadsLaunches(coin: ListedCoin): boolean {
  return (coin.kind === "blast_v1" && coin.verifiedTeam === true) || coin.verifiedCommunity === true;
}
