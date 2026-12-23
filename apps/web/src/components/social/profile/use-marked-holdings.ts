"use client";

import { useShellPrefs, setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { isSmallBalance } from "@blast/core/modules/social/portfolio/small-balance.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";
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

/** Home's and the coin page's rule: the team checked by Blast, or one of Blast's own V1 coins. */
const knownDeployer = (coin: PortfolioCoin) => coin.verified_team === true || blastV1Coin(coin.coin_type)?.verifiedTeam === true;

export function position(coin: PortfolioCoin, hidden: boolean): Position {
  const view = portfolioCoinOf(coin, hidden);
  const missing = hidden || view.gain || neverBought(coin) ? view.gainMissing : { note: "Gain requires a current price and complete cost." };
  return { ...view, coinType: coin.coin_type, verified: knownDeployer(coin), small: !hidden && isSmallBalance(coin.balance, coin.decimals ?? null, coin.coin_type), cost: coin.basis_complete ? view.cost : null, gainMissing: missing, usd: hidden ? null : holdingUsd(coin) };
}

const NO_COINS: readonly PortfolioCoin[] = [];

/** The value and rows must use the same snapshot and the same live marks. */
export function useMarkedHoldings(snapshot: SocialPortfolio | null, hidden = false) {
  const prices = usePortfolioPrices(snapshot);
  const state = snapshot && !hidden ? liveSummary({ status: "ready", summary: shellPortfolioSummary(snapshot, new Map()) }, snapshot, prices, coinKey) : null;
  const live = (snapshot?.coins ?? NO_COINS).map(coin => liveCoin(coin, priceOf(prices, coin)));
  return { summary: state?.status === "ready" ? state.summary : null, live, coins: live.map(coin => position(coin, hidden)) };
}

/**
 * A wallet's coins arrive without their cost. The trading record knows it for the coins the wallet bought;
 * what it holds beyond those was sent.
 */
export function withCost({ coins, pnl }: Pick<SocialWalletPage, "coins" | "pnl">) {
  const assets = new Map(pnl.assets.map(asset => [asset.coin_type, asset]));
  return coins && coins.map(coin => {
    const asset = assets.get(coin.coin_type);
    if (!asset?.basis_usd) return coin;
    const received = BigInt(coin.balance) - BigInt(asset.tracked_balance);
    if (received < 0n) return coin;
    return { ...coin, basis_usd: asset.basis_usd, basis_usd_exact: asset.basis_usd, received_atoms: received.toString(), basis_complete: true };
  });
}

/** One wallet's holdings, at the same live prices as an account's. */
export function useWalletHoldings(page: SocialWalletPage | undefined, hidden = false) {
  const held = useMemo(() => page ? { coins: withCost(page) as PortfolioCoin[] | null } : null, [page]);
  const prices = usePortfolioPrices(held);
  const live = (held?.coins ?? NO_COINS).map(coin => liveCoin(coin, priceOf(prices, coin)));
  const values = live.flatMap(coin => holdingUsd(coin) ?? []);
  return {
    live, coins: live.map(coin => position(coin, hidden)),
    worth: hidden || !held?.coins || (live.length > 0 && !values.length) ? null : worthDollars(values.reduce((total, value) => total + value, 0)),
  };
}

export function usePositionPreferences() {
  const { hideSmallBalances } = useShellPrefs();
  return { hideSmallBalances, onHideSmallBalancesChange: (hidden: boolean) => setShellPref("hideSmallBalances", hidden) };
}
