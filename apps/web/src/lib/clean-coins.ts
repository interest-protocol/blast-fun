import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { hasSlur } from "@blast/core/modules/social/create/coin-text-policy.ts";

import { withoutTestCoins } from "./test-launches.ts";

type Named = Readonly<{ name: string | null; symbol: string | null }>;

/**
 * Rows for a public list on Home: a coin whose name or ticker the launch form refuses (`hasSlur`) is left out. Only
 * lists do this. The coin's own page, its holders' portfolio and sell button, History and a typed search keep it.
 */
export function withoutSlurs<Row extends Named>(rows: readonly Row[]): readonly Row[] {
  return rows.some(hasSlur) ? rows.filter((row) => !hasSlur(row)) : rows;
}

/**
 * Trending's rows as the server seated them, without slurs. First place is always earned: when its coin drops out, the
 * next coin that did not pay takes it, never the paid one below it.
 */
export function rankedWithoutSlurs<Row extends Named & Readonly<{ promoted_until_ms?: number }>>(rows: readonly Row[]): readonly Row[] {
  const clean = withoutSlurs(rows);
  const earned = clean.findIndex((row) => !row.promoted_until_ms);
  if (clean[0] === rows[0] || earned < 1) return clean;
  return [clean[earned]!, ...clean.filter((_, index) => index !== earned)];
}

/** A Trending page as Home lists it: no test coins, no slurs. `total` drops by the coins removed from this page. */
export function listedCoins(page: HomeCoinsPage): HomeCoinsPage {
  const listed = withoutTestCoins(page);
  const coins = rankedWithoutSlurs(listed.coins);
  return coins === listed.coins ? listed : { ...listed, coins, total: Math.max(0, listed.total - (listed.coins.length - coins.length)) };
}

/** Launches' columns and paid coins as Home lists them. */
export function listedLaunches(home: AppHome): AppHome {
  const { new: fresh, graduating, graduated } = home.columns;
  return {
    ...home,
    columns: { new: withoutSlurs(fresh), graduating: withoutSlurs(graduating), graduated: withoutSlurs(graduated) },
    ...(home.promoted && { promoted: withoutSlurs(home.promoted) }),
  };
}
