"use client";

import { useShellPrefs, setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { isSmallBalance } from "@blast/core/modules/social/portfolio/small-balance.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { holdingUsd, portfolioCoinOf } from "../app-home/desktop/desktop-home-model.ts";
import { priceOf, usePortfolioPrices } from "../app-home/portfolio/use-portfolio";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { shellPortfolioSummary } from "../use-shell-portfolio";
import { liveCoin, liveSummary } from "../app-home/portfolio/portfolio-model";

/** Home's and the coin page's rule: the team checked by Blast, or one of Blast's own V1 coins. */
const knownDeployer = (coin: PortfolioCoin) => coin.verified_team === true || blastV1Coin(coin.coin_type)?.verifiedTeam === true;

export function position(coin: PortfolioCoin, hidden: boolean): Position {
  const view = portfolioCoinOf(coin, hidden);
  const missing = hidden || view.gain ? view.gainMissing : { note: "Gain requires a current price and complete cost." };
  return { ...view, coinType: coin.coin_type, verified: knownDeployer(coin), small: !hidden && isSmallBalance(coin.balance, coin.decimals ?? null, coin.coin_type), cost: coin.basis_complete ? view.cost : null, gainMissing: missing, usd: hidden ? null : holdingUsd(coin) };
}

/** The value and rows must use the same snapshot and the same live marks. */
export function useMarkedHoldings(snapshot: SocialPortfolio | null, hidden = false) {
  const prices = usePortfolioPrices(snapshot);
  const state = snapshot && !hidden ? liveSummary({ status: "ready", summary: shellPortfolioSummary(snapshot, new Map()) }, snapshot, prices, coinKey) : null;
  const coins = (snapshot?.coins ?? []).map(coin => position(liveCoin(coin, priceOf(prices, coin)), hidden));
  return { summary: state?.status === "ready" ? state.summary : null, coins };
}

export function usePositionPreferences() {
  const { hideSmallBalances } = useShellPrefs();
  return { hideSmallBalances, onHideSmallBalancesChange: (hidden: boolean) => setShellPref("hideSmallBalances", hidden) };
}
