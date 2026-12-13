"use client";

import { lazy, Suspense, useState } from "react";
import type { PnlCard } from "./pnl-card";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { tradeResults } from "./trade-result";
import { pnlFigure } from "./pnl-model";
import styles from "./Profile.module.css";
import { PnlCardLoading } from "./PnlCardLoading";

const PnlCardSheet = lazy(() => import("./PnlCardSheet"));

/** Never offer a closed card for a missing balance or for unaccounted transfers. */
export function cardPositions(pnl: SocialPnl, coins: readonly PortfolioCoin[]) {
  if (!pnl.history_complete || pnl.wallet_sync.status !== "ready") return [];
  const balances = new Map(coins.map((coin) => [coin.coin_type, coin.balance]));
  return pnl.assets.filter((asset) =>
    asset.tracked_balance === (balances.get(asset.coin_type) ?? "0")).flatMap(tradeResults);
}

export function PositionCards({ callsign, pnl, coins }: Readonly<{
  callsign: string;
  pnl: SocialPnl;
  coins: readonly PortfolioCoin[];
}>) {
  const [selected, setSelected] = useState("");
  const [card, setCard] = useState<PnlCard | null>(null);
  const assets = cardPositions(pnl, coins);
  const current = assets.find((asset) => asset.key === selected) ?? assets[0];
  if (!current) return null;
  const close = () => setCard(null);
  return <ProfileListEnd className={styles.coinCardPicker}>
    <SelectField aria-label="Coin PnL since launch" value={current.key} onChange={(event) => setSelected(event.target.value)}>
      {assets.map((item) => <option key={item.key} value={item.key}>
        {item.asset.symbol} · {item.period} · {pnlFigure(item.figures.total_usd).text}
      </option>)}
    </SelectField>
    <KitButton aria-haspopup="dialog" size="sm" onClick={() => setCard({ callsign, asset: current.asset, figures: current.figures, period: current.period, returnText: current.returnText, wallet: true })}>Coin card</KitButton>
    {card ? <Suspense fallback={<PnlCardLoading onClose={close} />}>
      <PnlCardSheet card={card} onClose={close} />
    </Suspense> : null}
  </ProfileListEnd>;
}
