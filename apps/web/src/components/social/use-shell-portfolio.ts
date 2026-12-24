"use client";

import { useCallback } from "react";

import type { PortfolioSummary } from "#web/components/blast-ui/portfolio.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";

import { atomsValue, servedUsd } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { dockToday } from "./portfolio/today-model";
import { portfolioFigures, pricedFigures, valuationHoldingsReady } from "./portfolio/portfolio-model";

type ServedAmount = NonNullable<SocialPortfolio["balances"]>["sui"];

function walletCoin(amount: ServedAmount, decimals: number): Readonly<{ units: number; usd: number | null }> {
  return { units: atomsValue(amount.atoms, decimals) ?? 0, usd: amount.usd === null ? null : amount.usd_subcent ?? servedUsd(amount.usd, amount.atoms) };
}

/** The wallet's SUI and USDC as the shell's pill shows them; absent until the balances are read. */
export function shellWallet(portfolio: SocialPortfolio): PortfolioSummary["wallet"] {
  const balances = portfolio.balances;
  return balances ? { sui: walletCoin(balances.sui, 9), usdc: walletCoin(balances.usdc, 6) } : undefined;
}

/** Keep complete totals separate from the known subtotal when some assets are unpriced. */
export function shellPortfolioSummary(portfolio: SocialPortfolio, prices: ReadonlyMap<string, SocialPriceHistory | null>): PortfolioSummary {
  const sale = (portfolio.coins ?? []).flatMap((coin) => {
    const price = prices.get(coin.coin_type);
    return price ? [price] : [];
  });
  const { total: completeTotal, ...breakdown } = portfolioFigures(portfolio);
  const priced = pricedFigures(portfolio);
  return { total_usd: completeTotal,
    ...(completeTotal === null && valuationHoldingsReady(portfolio) ? { unpriced_assets: true as const } : {}),
    ...(priced ? { known_value_usd: priced.total,
      known_breakdown: { coins: priced.coins, committed: priced.committed, claimable: priced.claimable } } : {}),
    breakdown, today: dockToday(portfolio, sale, prices.get(SUI_COIN_TYPE)), ...walletPart(shellWallet(portfolio)) };
}

function walletPart(wallet: PortfolioSummary["wallet"]): Pick<PortfolioSummary, "wallet"> {
  return wallet ? { wallet } : {};
}

/**
 * Reads the viewer's portfolios again after something moved them: a trade, a claim, a deposit, a sale closing funded.
 * The shell itself reads none: the header reads the one of the wallet it shows (`useHomeWalletPortfolio`).
 */
export function useRefreshPortfolio(): () => void {
  const client = useAppQueryClient();
  return useCallback(() => void client.invalidateQueries({ queryKey: queryKeys.me.portfolio() }, { cancelRefetch: false }), [client]);
}
