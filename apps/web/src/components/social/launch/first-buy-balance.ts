import { hashKey, type QueryClient } from "@tanstack/react-query";
import { amtExact } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { walletCoinBalanceQuery } from "../coins/use-wallet-coin-balance";
import { portfolioQuery } from "../queries";

function firstBuyBalance(portfolio: SocialPortfolio | undefined, quote: string) {
  const currency = createQuoteOf(quote);
  if (!currency || portfolio?.wallet_sync?.status !== "ready") return null;
  const atoms = quote === SUI_COIN_TYPE ? portfolio.balances?.sui.atoms
    : quote === USDC_COIN_TYPE ? portfolio.balances?.usdc.atoms
    : portfolio.coins?.find(coin => coin.coin_type === quote)?.balance;
  return atoms == null ? null : amtExact({ n: BigInt(atoms), scale: currency.decimals }, "floor");
}

export type WalletSource = Readonly<{
  address: string; quote: string; single: boolean; token: Parameters<typeof portfolioQuery>[0];
}>;

/** Read the header cache passively. An observer with enabled:false would keep old
 * holdings alive and miss invalidation when the retained data itself is unchanged. */
export function balanceSource(client: QueryClient, { address, quote, single, token }: WalletSource) {
  const cash = quote === SUI_COIN_TYPE || quote === USDC_COIN_TYPE;
  const scoped = portfolioQuery(token, undefined, cash, address).queryKey;
  // Only a sole wallet can use the phone's combined summary.
  const fallback = cash && single ? portfolioQuery(token).queryKey : null;
  // Standard publishing already checks the signer. A top-up can reach that
  // check before it reaches the portfolio index.
  const signer = quote === SUI_COIN_TYPE ? walletCoinBalanceQuery(address, quote, token).queryKey : null;
  const hashes = new Set([hashKey(scoped), fallback && hashKey(fallback), signer && hashKey(signer)]);
  return {
    subscribe: (notify: () => void) => client.getQueryCache().subscribe(({ query }) => {
      if (hashes.has(query.queryHash)) notify();
    }),
    snapshot: () => {
      const verified = signer && client.getQueryState(signer);
      if (verified && (verified.status !== "pending" || verified.fetchStatus !== "idle")) {
        if (verified.status !== "success" || verified.isInvalidated || verified.fetchStatus !== "idle") return null;
        return amtExact({ n: verified.data.atoms, scale: 9 }, "floor");
      }
      const read = client.getQueryState(scoped) ?? (fallback && client.getQueryState(fallback));
      if (read?.status !== "success" || read.isInvalidated) return null;
      return firstBuyBalance(read.data, quote);
    },
  };
}
