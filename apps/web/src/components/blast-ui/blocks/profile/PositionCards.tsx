"use client";

import { useState } from "react";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { ProfileListEnd } from "./ProfileBoard.tsx";
import { tradeResults } from "#web/components/social/profile/trade-result.ts";
import { pnlFigure } from "#web/components/social/profile/pnl-model.ts";
import styles from "#web/components/social/profile/Profile.module.css";
import { PnlCardButton } from "./PnlCardButton.tsx";

/** Never offer a closed card for a missing balance or for unaccounted transfers. */
function cardPositions(pnl: SocialPnl, coins: readonly PortfolioCoin[]) {
  if (!pnl.history_complete || pnl.wallet_sync.status !== "ready") return [];
  const balances = new Map(coins.map((coin) => [coin.coin_type, coin.balance]));
  return pnl.assets.filter((asset) =>
    asset.tracked_balance === (balances.get(asset.coin_type) ?? "0")).flatMap(tradeResults);
}

function currentPrice(asset: SocialPnl["assets"][number], coins: readonly PortfolioCoin[]) {
  const coin = coins.find(item => item.coin_type === asset.coin_type);
  if (!coin?.value_usd_exact || coin.balance === "0" || coin.balance !== asset.tracked_balance) return;
  if (!coin.basis_complete || coin.basis_usd !== asset.basis_usd || !coin.value_usd || !asset.basis_usd || !asset.unrealized_usd) return;
  const cents = (usd: string) => BigInt(usd.replace(".", ""));
  if (cents(coin.value_usd) !== cents(asset.basis_usd) + cents(asset.unrealized_usd)) return;
  return Number(coin.value_usd_exact) / Number(coin.balance);
}

export function PositionCards({ callsign, pnl, coins }: Readonly<{
  callsign: string;
  pnl: SocialPnl;
  coins: readonly PortfolioCoin[];
}>) {
  const [selected, setSelected] = useState("");
  const assets = cardPositions(pnl, coins);
  const current = assets.find((asset) => asset.key === selected) ?? assets[0];
  if (!current) return null;
  return <ProfileListEnd className={styles.coinCardPicker}>
    <SelectField aria-label="Coin PnL since launch" value={current.key} onChange={(event) => setSelected(event.target.value)}>
      {assets.map((item) => <option key={item.key} value={item.key}>
        {item.asset.symbol} · {item.period} · {pnlFigure(item.figures.total_usd).text}
      </option>)}
    </SelectField>
    <PnlCardButton coin snapshot={() => ({
      callsign, asset: current.asset, mark: currentPrice(current.asset, coins),
      figures: current.figures, period: current.period, returnText: current.returnText, wallet: true,
    })} />
  </ProfileListEnd>;
}
