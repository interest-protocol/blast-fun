"use client";

import { useShellPrefs, setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { isSmallBalance } from "@blast/core/modules/social/portfolio/small-balance.ts";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { useMemo } from "react";
import { neverBought } from "#web/lib/bought-part.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import { holdingUsd, portfolioCoinOf, worthDollars } from "../app-home/desktop/desktop-home-model.ts";
import { priceOf, usePortfolioPrices } from "../app-home/portfolio/use-portfolio";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { shellPortfolioSummary } from "../use-shell-portfolio";
import { liveCoin, liveSummary } from "../app-home/portfolio/portfolio-model";

export function position(coin: PortfolioCoin, hidden: boolean): Position {
  const view = portfolioCoinOf(coin, hidden);
  const missing = hidden || view.gain || neverBought(coin) ? view.gainMissing : { note: "Gain requires a current price and complete cost." };
  return { ...view, coinType: coin.coin_type, small: !hidden && isSmallBalance(coin.balance, coin.decimals ?? null, coin.coin_type), cost: coin.basis_complete ? view.cost : null, gainMissing: missing, usd: hidden ? null : holdingUsd(coin) };
}

const NO_COINS: readonly PortfolioCoin[] = [];

/** The value and rows must use the same snapshot and the same live marks. */
export function useMarkedHoldings(snapshot: SocialPortfolio | null, hidden = false) {
  const prices = usePortfolioPrices(snapshot);
  const state = snapshot && !hidden ? liveSummary({ status: "ready", summary: shellPortfolioSummary(snapshot, new Map()) }, snapshot, prices, coinKey) : null;
  const live = (snapshot?.coins ?? NO_COINS).map(coin => liveCoin(coin, priceOf(prices, coin)));
  return { summary: state?.status === "ready" ? state.summary : null, live, coins: live.map(coin => position(coin, hidden)) };
}

/** One wallet's holdings, at the same live prices as an account's. */
export function useWalletHoldings(page: SocialWalletPage | undefined, hidden = false) {
  const held = useMemo(() => page ? { coins: page.coins as PortfolioCoin[] | null } : null, [page]);
  const prices = usePortfolioPrices(held);
  const live = (held?.coins ?? NO_COINS).map(coin => liveCoin(coin, priceOf(prices, coin)));
  const values = live.flatMap(coin => holdingUsd(coin) ?? []);
  // A coin without a price is left out of the sum, so the sum is not the whole.
  const about = values.length < live.length ? "≈ " : "";
  return {
    live, coins: live.map(coin => position(coin, hidden)),
    worth: hidden || !held?.coins || (live.length > 0 && !values.length) ? null : about + worthDollars(values.reduce((total, value) => total + value, 0)),
  };
}

export function usePositionPreferences() {
  const { hideSmallBalances } = useShellPrefs();
  return { hideSmallBalances, onHideSmallBalancesChange: (hidden: boolean) => setShellPref("hideSmallBalances", hidden) };
}
