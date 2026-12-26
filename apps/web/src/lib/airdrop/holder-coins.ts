import { HOME_COINS_MAX_IDS, HOME_DEFAULT_QUERY, HOME_DEFAULT_WINDOW, HOME_PAGE_MAX, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { normalizeTradeCoinQuery } from "@blast/core/web/contracts/trades.ts";
import { isValidStructTag } from "@mysten/sui/utils";
import { fetchHomeCoins, fetchHomePage } from "#web/components/social/coin-home/home-client.ts";
import type { WalletCoinCatalogPage, WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { fetchTradeCoins } from "#web/components/social/coins/swap-client.ts";
import { tradableCoinView } from "#web/components/social/coins/swap-model.ts";
import { cleanTrending } from "#web/lib/clean-coins.ts";
import { readVisiblePage, withoutTestCoins } from "#web/lib/test-launches.ts";

/** The coins somebody is known to hold. A sale's coin counts once it trades: before that its holders are not followed. */
function heldCoins(coins: readonly HomeCoin[]): WalletCoinView[] {
  return coins.flatMap((coin) => {
    if (!coin.holders || (coin.presale_id !== null && coin.lifecycle !== "migrated")) return [];
    const { coin_type, symbol, name, decimals, icon_url, presale_id, verified_team } = coin;
    return [{ ...tradableCoinView({ coin_type, symbol, name, decimals, icon_url, usd_price: null, presale_id, verified_team }), holders: coin.holders }];
  });
}

/** Only coins whose holders Blast follows: in Trending's order, or those a search or a pasted coin type names. */
export async function listHolderCoins(query: string | null, signal: AbortSignal, cursor?: string | null): Promise<WalletCoinCatalogPage> {
  if (query === null) {
    return readVisiblePage<WalletCoinCatalogPage>(
      cursor ?? null,
      async (at) => {
        const page = cleanTrending(await fetchHomePage({ ...HOME_DEFAULT_QUERY, sort: "trending", limit: HOME_PAGE_MAX }, at, signal));
        return { coins: heldCoins(page.coins), nextCursor: page.next_cursor };
      },
      (page) => page,
      (page) => page.coins.length,
      (page) => page.nextCursor,
    );
  }
  const { coins } = await fetchTradeCoins({ q: query, limit: HOME_COINS_MAX_IDS, includeLaunch: true, sort: "volume" }, signal);
  // A whole coin type names one coin; a type nobody knows is searched as text, and must not bring another coin.
  const type = isValidStructTag(query.trim()) ? normalizeTradeCoinQuery(query) : null;
  const ids = coins.filter((coin) => type === null || coin.coin_type === type).map((coin) => coin.presale_id ?? coin.coin_type);
  if (ids.length === 0) return { coins: [], nextCursor: null };
  const found = await fetchHomeCoins(ids, HOME_DEFAULT_WINDOW, signal, 1);
  return { coins: heldCoins(withoutTestCoins(found).coins), nextCursor: null };
}
