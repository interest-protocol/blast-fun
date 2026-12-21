"use client";

import { useState } from "react";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { DiagnosticCode, DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { ProfileBalance, PublicBalance } from "./ProfileBalance";
import { PositionSheet } from "#web/components/blast-ui/blocks/profile/PositionSheet.tsx";
import { pnlFigure } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "#web/components/social/coins/swap-model.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { ActivityError, EmptyActivity, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { Portfolio } from "#web/components/social/app-home/portfolio/index.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionCards } from "#web/components/blast-ui/blocks/profile/PositionCards.tsx";
import type { Loadable } from "#web/components/social/profile/use-profile-data.ts";
import { PositionList, PositionListSkeleton } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { position, useMarkedHoldings, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";

export type PositionPortfolio = Pick<Portfolio, "coins" | "positions" | "hidden" | "retryHoldings" | "quickSell" | "holdingsMessage"> & Partial<Pick<Portfolio, "state" | "address">>;

function SellPosition({ name, control, size = "sm" }: Readonly<{ name: string; control: ReturnType<Portfolio["quickSell"]>; size?: "sm" | "md" }>) {
  const run = useShellActions();
  const { swapCoin, ...sell } = control;
  if (!swapCoin || sell.disabled || sell.busy) return <PortfolioSell name={name} {...sell} />;
  return <KitButton size={size} variant="line" onClick={() => run("openTrade", encodeTradeAction({ side: "sell", coin: swapCoin }))}>Sell</KitButton>;
}

type OwnerHoldings = Readonly<{ portfolio?: PositionPortfolio; callsign: string; pnl: Loadable<SocialPnl> }>;

export function OwnPositions(props: OwnerHoldings) {
  const { portfolio } = props;
  const summary = portfolio?.state?.status === "ready" ? portfolio.state.summary : null;
  return <>
    {portfolio?.address ? <ProfileBalance summary={summary} address={portfolio.address} hidden={portfolio.hidden} pnl={props.pnl} callsign={props.callsign} /> : null}
    <WalletPositions {...props} />
  </>;
}

/** Lifetime realized PnL on one coin, from the trading record; omitted when unknown. */
function realizedOf(pnl: Loadable<SocialPnl>, coinType: string) {
  const asset = pnl.status === "ready" ? pnl.value.assets.find(item => item.coin_type === coinType) : undefined;
  if (!asset?.realized_usd) return null;
  const figure = pnlFigure(asset.realized_usd);
  return { text: figure.text, tone: figure.tone };
}

function WalletPositions({ portfolio, callsign, pnl }: OwnerHoldings) {
  const preferences = usePositionPreferences();
  // The sheet keeps its coin through the closing motion; `open` drops first.
  const [opened, setOpened] = useState<{ key: string; open: boolean } | null>(null);
  if (!portfolio) return <ProfileListNote>Connect a wallet to see positions.</ProfileListNote>;
  if (portfolio.positions === "unavailable") return <ProfileListNote>
    <DiagnosticText message={portfolio.holdingsMessage ?? diagnosticMessage("Positions unavailable.")} /> <KitButton size="xs" variant="text" onClick={portfolio.retryHoldings}>Try again</KitButton>
  </ProfileListNote>;
  if (portfolio.positions === "pending" || !portfolio.coins) return <PositionListSkeleton action />;
  const coins = portfolio.coins;
  const rows = coins.map((coin) => position(coin, portfolio.hidden));
  const shown = opened ? rows.find(row => row.key === opened.key) : undefined;
  const source = opened ? coins.find(coin => coin.coin_type === opened.key) : undefined;
  return <>
    <PositionList {...preferences}
      action={(coin) => <SellPosition name={coin.symbol} control={portfolio.quickSell(coin.key)} />}
      onOpen={(coin) => setOpened({ key: coin.key, open: true })}
      coins={rows}
      empty={<EmptyState icon={<HelmetMark />} title="No open positions"><KitButtonLink href={HOME_PATH} size="sm" variant="line">Explore coins</KitButtonLink></EmptyState>}
    />
    {shown && opened ? <PositionSheet
      coin={shown}
      open={opened.open}
      onClose={() => setOpened({ ...opened, open: false })}
      onClosed={() => setOpened(null)}
      realized={portfolio.hidden || !source ? null : realizedOf(pnl, source.coin_type)}
      sell={<SellPosition name={shown.symbol} control={portfolio.quickSell(shown.key)} size="md" />}
      share={!portfolio.hidden && pnl.status === "ready" && source ? <PositionCards callsign={callsign} coins={coins} pnl={pnl.value} coinType={source.coin_type} /> : null}
    /> : null}
  </>;
}

export function PublicPositions({ name, portfolio, retry, hidden = false }: Readonly<{ name: string; retry?: () => void; hidden?: boolean; portfolio: Loadable<SocialPortfolio> }>) {
  const preferences = usePositionPreferences();
  const snapshot = portfolio.status === "ready" ? portfolio.value : null;
  const sync = snapshot?.wallet_sync?.status;
  const { summary, coins } = useMarkedHoldings(sync === "ready" ? snapshot : null, hidden);
  if (sync === "syncing") return <ProfileListNote>Syncing their positions…</ProfileListNote>;
  if (portfolio.status === "error" || snapshot?.coins === null || (snapshot && sync !== "ready")) return <ActivityError title="Their positions could not load." retry={retry}>
    <DiagnosticCode generic="Their positions could not load."
      message={(portfolio.status === "error" && portfolio.message) || diagnosticMessage("Their positions could not load.")} />
  </ActivityError>;
  if (!snapshot?.coins) return <PositionListSkeleton />;
  return <>
    {summary ? <PublicBalance summary={summary} snapshot={snapshot} /> : null}
    <PositionList {...preferences} coins={coins} empty={<EmptyActivity title={name + " has no other coins."} />} />
  </>;
}
