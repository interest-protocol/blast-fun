"use client";

import { useState } from "react";
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { PnlCardButton } from "#web/components/blast-ui/blocks/profile/PnlCardButton.tsx";
import { canCreatePnlCard, pnlFigure } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { PositionCards } from "#web/components/blast-ui/blocks/profile/PositionCards.tsx";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { PositionSheet } from "#web/components/blast-ui/blocks/profile/PositionSheet.tsx";
import { assetReturn } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "#web/components/social/coins/swap-model.ts";
import { usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { Holdings, OwnPortfolio, ProfileRead } from "./use-profile-read.ts";

function SellPosition({ name, control, size = "sm" }: Readonly<{ name: string; control: ReturnType<OwnPortfolio["quickSell"]>; size?: "sm" | "md" }>) {
  const run = useShellActions();
  const { swapCoin, ...sell } = control;
  if (!swapCoin || sell.disabled || sell.busy) return <PortfolioSell name={name} size={size} {...sell} />;
  return <KitButton size={size} variant="line" onClick={() => run("openTrade", encodeTradeAction({ side: "sell", coin: swapCoin }))}>Sell</KitButton>;
}

/** The card carries the row's own figure: what this coin made since launch. */
function coinCard(asset: PnlAsset | undefined, callsign: string | undefined) {
  if (!asset || !callsign || !canCreatePnlCard(asset)) return null;
  return <PnlCardButton icon label={`PnL card for ${asset.symbol}`} snapshot={() => ({
    callsign, asset, figures: asset, period: "Since launch", returnText: assetReturn(asset), wallet: true,
  })} />;
}

/** Lifetime realized PnL on one coin, from the trading record; omitted when unknown. */
function realizedOf(record: SocialPnl | undefined, coinType: string) {
  const asset = record?.assets.find(item => item.coin_type === coinType);
  return asset?.realized_usd ? pnlFigure(asset.realized_usd) : null;
}

const FAILED = "Positions could not load.";

/** Why there is no row, in the list's own frame. */
function emptyHoldings(holdings: Holdings, own: boolean) {
  if (holdings.status === "none" && own) return <EmptyState compact title="Connect a wallet to see positions." />;
  if (holdings.status === "syncing") return <EmptyState compact role="status" title="Syncing positions…" />;
  if (holdings.status === "error") return <ActivityError title={FAILED} retry={holdings.retry}>
    <DiagnosticCode generic={FAILED} message={holdings.message ?? diagnosticMessage(FAILED)} />
  </ActivityError>;
  return <EmptyActivity title="No open positions" />;
}

/**
 * What the chosen wallets hold, and what they sold out of. Your row opens the position and sells
 * from the header's wallet. Anyone else's goes to the coin and offers its PnL card.
 */
export function ProfilePositions({ read, callsign, hidden, trade }: Readonly<{
  read: Pick<ProfileRead, "pnl" | "holdings">;
  /** Whose cards these are; a wallet with no account has none. */
  callsign?: string;
  hidden: boolean;
  /** Your own page: the header wallet that can sell, and whether it is among the wallets shown. */
  trade?: Readonly<{ portfolio?: OwnPortfolio; shown: boolean }>;
}>) {
  const preferences = usePositionPreferences();
  // The sheet keeps its coin through the closing motion; `open` drops first.
  const [opened, setOpened] = useState<{ key: string; open: boolean } | null>(null);
  const { holdings } = read;
  const record = read.pnl.status === "ready" ? read.pnl.value : undefined;
  const assets = new Map(record?.assets.map(asset => [asset.coin_type, asset]));
  const rows = holdings.status === "ready" ? holdings.rows : [];
  const portfolio = trade?.shown ? trade.portfolio : undefined;
  const sellable = new Set(portfolio?.coins?.map(coin => coin.coin_type));
  const sell = (key: string, name: string, size?: "md") => portfolio && sellable.has(key)
    ? <SellPosition control={portfolio.quickSell(key)} name={name} size={size} /> : null;
  const card = (coinType: string) => hidden ? null : coinCard(assets.get(coinType), callsign);
  const shown = opened ? rows.find(row => row.key === opened.key) : undefined;
  return <>
    <PositionList {...preferences}
      action={coin => trade ? sell(coin.key, coin.symbol) : card(coin.key)}
      closed={hidden ? [] : record?.assets}
      closedAction={asset => card(asset.coin_type)}
      coins={rows}
      empty={emptyHoldings(holdings, !!trade)}
      onOpen={trade && (coin => setOpened({ key: coin.key, open: true }))}
      pending={holdings.status === "loading"} />
    {shown && opened ? <PositionSheet
      coin={{ ...shown, href: shown.href ?? coinPagePath(shown.key) }}
      open={opened.open}
      onClose={() => setOpened({ ...opened, open: false })}
      onClosed={() => setOpened(null)}
      realized={hidden ? null : realizedOf(record, shown.key)}
      sell={sell(shown.key, shown.symbol, "md")}
      share={!hidden && callsign && record && holdings.status === "ready" ? <PositionCards callsign={callsign} coins={holdings.sources} pnl={record} coinType={shown.key} /> : null}
    /> : null}
  </>;
}
