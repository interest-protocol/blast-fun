"use client";

import { useState } from "react";
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { MissingRows } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { PnlCardButton } from "#web/components/blast-ui/blocks/profile/PnlCardButton.tsx";
import { canCreatePnlCard, pnlFigure } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { PositionCards } from "#web/components/blast-ui/blocks/profile/PositionCards.tsx";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { PositionSheet } from "#web/components/blast-ui/blocks/profile/PositionSheet.tsx";
import { assetReturn, soldOut, withTotal } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { position, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { Withheld } from "./ProfileTrades.tsx";
import type { Holdings, OwnPortfolio, ProfileRead } from "./use-profile-read.ts";

/** The card carries the row's own figure: what this coin made since launch. */
function coinCard(asset: PnlAsset | undefined, callsign: string | undefined, wallet?: string) {
  if (!asset || !callsign || !canCreatePnlCard(asset)) return null;
  return <PnlCardButton row label={`PnL card for ${asset.symbol}`} snapshot={() => ({
    callsign, asset, figures: asset, period: "Since launch", returnText: assetReturn(asset), wallet,
  })} />;
}

/** Lifetime realized PnL on one coin, from the trading record; omitted when unknown. */
function realizedOf(record: SocialPnl | undefined, coinType: string) {
  const asset = record?.assets.find(item => item.coin_type === coinType);
  return asset?.realized_usd ? pnlFigure(asset.realized_usd) : null;
}

const FAILED = "Positions couldn’t load.";

/** Why there is no row, in the list's own frame. */
function emptyHoldings(holdings: Holdings, own: boolean) {
  if (holdings.status === "none" && own) return <EmptyState compact title="Connect a wallet to see positions." />;
  if (holdings.status === "private") return <Withheld what="Positions" />;
  if (holdings.status === "syncing") return <EmptyState compact role="status" title="Syncing positions…" />;
  if (holdings.status === "error") return <ActivityError title={FAILED} retry={holdings.retry}>
    <DiagnosticCode generic={FAILED} message={holdings.message ?? diagnosticMessage(FAILED)} />
  </ActivityError>;
  return <EmptyActivity title="No positions" />;
}

/** Every card one position can make, for the account that signs them. */
function sheetCards({ pnl, holdings }: PositionsRead, coinType: string, signer: string | undefined, wallet?: string) {
  if (!signer || pnl.status !== "ready" || holdings.status !== "ready") return null;
  return <PositionCards callsign={signer} coins={holdings.sources} coinType={coinType} pnl={pnl.value} wallet={wallet} />;
}

type PositionsRead = Pick<ProfileRead, "pnl" | "holdings" | "withheld" | "retry">;

/** Whether the trading record can be used, and if not, why. */
function recordState({ pnl, withheld }: PositionsRead, hidden: boolean) {
  if (withheld || hidden || pnl.status === "none") return "none";
  if (pnl.status !== "ready") return pnl.status;
  return pnl.value.wallet_sync.status === "ready" ? "ready" : "syncing";
}

/** Why the list is empty. Only a record that is read to its end proves nothing was traded. */
function emptyPositions(read: PositionsRead, state: ReturnType<typeof recordState>, own: boolean) {
  const { holdings, pnl, retry } = read;
  if (holdings.status !== "ready") return emptyHoldings(holdings, own);
  if (state === "error") return <ActivityError title={FAILED} retry={retry} />;
  if (state === "syncing") return <EmptyState compact role="status" title="Syncing positions…" />;
  return <EmptyActivity title={pnl.status === "ready" && !pnl.value.history_complete ? "No positions found yet" : "No positions"} />;
}

/** Under coins whose PnL is not there yet, or could not be read. */
function resultNotice(state: ReturnType<typeof recordState>, retry?: () => void) {
  if (state === "error") return <MissingRows text="PnL couldn’t load." retry={retry ?? (() => {})} />;
  return state === "syncing" ? <span role="status">PnL is still syncing…</span> : undefined;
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
    return <PortfolioSell {...control} from={from} name={name} size={size} />;
  };
}

/** The coins held now, each with its whole PnL, and the ones sold out of. Nothing is sold out of until the holdings say so. */
function positionsOf(holdings: Holdings, assets: ReadonlyMap<string, PnlAsset>, hidden: boolean) {
  if (holdings.status !== "ready") return { rows: [], sold: [] };
  if (hidden) return { rows: holdings.rows, sold: [] };
  const sources = new Map(holdings.sources.map(coin => [coin.coin_type, coin]));
  const rows = holdings.rows.map(row => {
    const coin = sources.get(row.key);
    return coin ? withTotal(row, coin, assets.get(row.key)) : row;
  });
  return { rows, sold: [...assets.values()].filter(asset => soldOut(asset) && !sources.has(asset.coin_type)) };
}

/**
 * What the chosen wallets hold, and what they sold out of. Your row opens the position and sells
 * from the header's wallet. Anyone else's goes to the coin. Every coin with a known PnL has its card.
 */
export function ProfilePositions({ read, callsign, wallet, hidden, trade }: Readonly<{
  read: PositionsRead;
  /** Whose cards these are; a wallet with no account has none. */
  callsign?: string;
  /** One wallet's positions, by its address, rather than the account's across its linked wallets. */
  wallet?: string;
  hidden: boolean;
  trade?: Trade;
}>) {
  const preferences = usePositionPreferences();
  // The sheet keeps its coin through the closing motion; `open` drops first.
  const [opened, setOpened] = useState<{ key: string; open: boolean } | null>(null);
  const { holdings } = read;
  const state = recordState(read, hidden);
  const record = state === "ready" && read.pnl.status === "ready" ? read.pnl.value : undefined;
  const assets = new Map(record?.assets.map(asset => [asset.coin_type, asset]));
  const { rows, sold } = positionsOf(holdings, assets, hidden);
  const sell = sellOf(trade, hidden);
  // No card while amounts are hidden, or for a wallet with no account to sign it.
  const signer = hidden ? undefined : callsign;
  // A held coin has a card only when its row shows the whole PnL, so the two never disagree.
  const partial = new Set(rows.filter(row => !row.gain).map(row => row.key));
  const card = (coinType: string) => partial.has(coinType) ? null : coinCard(assets.get(coinType), signer, wallet);
  const shown = opened ? rows.find(row => row.key === opened.key) : undefined;
  return <>
    <PositionList {...preferences}
      action={trade && (coin => sell(coin.key, coin.symbol))}
      card={card}
      coins={rows}
      empty={emptyPositions(read, state, !!trade)}
      notice={resultNotice(state, read.retry)}
      onOpen={trade && (coin => setOpened({ key: coin.key, open: true }))}
      pending={holdings.status === "loading" || (holdings.status === "ready" && !rows.length && state === "loading")}
      resultsPending={state === "loading"}
      sold={sold} />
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
