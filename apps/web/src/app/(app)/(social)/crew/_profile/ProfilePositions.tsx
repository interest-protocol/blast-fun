"use client";

import { useState } from "react";
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { shortAddress } from "@blast/core/web/format.ts";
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
import { position, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { AMOUNTS_HIDDEN, Withheld } from "./ProfileTrades.tsx";
import type { Holdings, OwnPortfolio, ProfileRead } from "./use-profile-read.ts";

function SellPosition({ name, control, from, size = "sm" }: Readonly<{ name: string; control: ReturnType<OwnPortfolio["quickSell"]>; from?: string; size?: "sm" | "md" }>) {
  const run = useShellActions();
  const { swapCoin, ...sell } = control;
  if (!swapCoin || sell.disabled || sell.busy) return <PortfolioSell from={from} name={name} size={size} {...sell} />;
  return <KitButton aria-label={`Sell ${name}`} size={size} variant="line" onClick={() => run("openTrade", encodeTradeAction({ side: "sell", coin: swapCoin }))}>Sell</KitButton>;
}

/** The card carries the row's own figure: what this coin made since launch. */
function coinCard(asset: PnlAsset | undefined, callsign: string | undefined, wallet: boolean) {
  if (!asset || !callsign || !canCreatePnlCard(asset)) return null;
  return <PnlCardButton icon label={`PnL card for ${asset.symbol}`} snapshot={() => ({
    callsign, asset, figures: asset, period: "Since launch", returnText: assetReturn(asset), wallet,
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
  if (holdings.status === "private") return <Withheld what="Positions" />;
  if (holdings.status === "syncing") return <EmptyState compact role="status" title="Syncing positions…" />;
  if (holdings.status === "error") return <ActivityError title={FAILED} retry={holdings.retry}>
    <DiagnosticCode generic={FAILED} message={holdings.message ?? diagnosticMessage(FAILED)} />
  </ActivityError>;
  return <EmptyActivity title="No open positions" />;
}

/** Every card one position can make, for the account that signs them. */
function sheetCards({ pnl, holdings }: PositionsRead, coinType: string, signer: string | undefined, wallet: boolean) {
  if (!signer || pnl.status !== "ready" || holdings.status !== "ready") return null;
  return <PositionCards callsign={signer} coins={holdings.sources} coinType={coinType} pnl={pnl.value} wallet={wallet} />;
}

type PositionsRead = Pick<ProfileRead, "pnl" | "holdings" | "withheld" | "retry">;

/** Why no sold coin shows. Only a record that is read to its end proves there is none. */
function emptyExits({ pnl, holdings, retry, withheld }: PositionsRead, hidden: boolean, own: boolean) {
  if (withheld) return <Withheld what="Positions" />;
  if (hidden) return AMOUNTS_HIDDEN;
  if (pnl.status === "none" && holdings.status === "none") return emptyHoldings(holdings, own);
  if (pnl.status === "error" || pnl.status === "none") return <ActivityError title={FAILED} retry={retry} />;
  if (pnl.status === "ready" && pnl.value.wallet_sync.status !== "ready") return <EmptyState compact role="status" title="Syncing positions…" />;
  return <EmptyState compact title={pnl.status === "ready" && !pnl.value.history_complete ? "No closed positions found yet" : "No closed positions"} />;
}

/** Your own page: the header wallet that can sell, whether it is among the wallets shown, and whether others are too. */
type Trade = Readonly<{ portfolio?: OwnPortfolio; shown: boolean; several?: boolean }>;

/** Sell for the coins the header's wallet holds, and nothing for the rest. */
function sellOf(trade: Trade | undefined, hidden: boolean) {
  const portfolio = trade?.shown ? trade.portfolio : undefined;
  const held = new Map(portfolio?.coins?.map(coin => [coin.coin_type, coin]));
  return function sell(key: string, name: string, size?: "md") {
    const coin = held.get(key);
    if (!portfolio || !coin) return null;
    // The row adds up several wallets. A sale takes from one, so its menu says which, and how much is there.
    const control = portfolio.quickSell(key);
    const left = position({ ...coin, balance: control.left ?? coin.balance }, hidden).amount;
    const from = trade?.several && portfolio.address ? [shortAddress(portfolio.address), left].filter(Boolean).join(" · ") : undefined;
    return <SellPosition control={control} from={from} name={name} size={size} />;
  };
}

/**
 * What the chosen wallets hold, and what they sold out of. Your row opens the position and sells
 * from the header's wallet. Anyone else's goes to the coin and offers its PnL card.
 */
export function ProfilePositions({ read, callsign, wallet = false, hidden, trade }: Readonly<{
  read: PositionsRead;
  /** Whose cards these are; a wallet with no account has none. */
  callsign?: string;
  /** One wallet's positions, rather than the account's across its linked wallets. */
  wallet?: boolean;
  hidden: boolean;
  trade?: Trade;
}>) {
  const preferences = usePositionPreferences();
  // The sheet keeps its coin through the closing motion; `open` drops first.
  const [opened, setOpened] = useState<{ key: string; open: boolean } | null>(null);
  const { holdings } = read;
  const record = read.pnl.status === "ready" ? read.pnl.value : undefined;
  const assets = new Map(record?.assets.map(asset => [asset.coin_type, asset]));
  const rows = holdings.status === "ready" ? holdings.rows : [];
  const sell = sellOf(trade, hidden);
  // No card while amounts are hidden, or for a wallet with no account to sign it.
  const signer = hidden ? undefined : callsign;
  const card = (coinType: string) => coinCard(assets.get(coinType), signer, wallet);
  const shown = opened ? rows.find(row => row.key === opened.key) : undefined;
  return <>
    <PositionList {...preferences}
      action={trade || callsign ? coin => trade ? sell(coin.key, coin.symbol) : card(coin.key) : undefined}
      closed={hidden ? [] : record?.assets}
      closedAction={asset => card(asset.coin_type)}
      closedEmpty={emptyExits(read, hidden, !!trade)}
      closedPending={!hidden && read.pnl.status === "loading"}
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
      share={sheetCards(read, shown.key, signer, wallet)}
    /> : null}
  </>;
}
