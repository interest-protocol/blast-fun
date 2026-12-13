"use client";

/*
 * Positions, the profile's first section: what this address holds, each row with what it is worth,
 * the gain on it and Sell. The figures are the drawer's own (`usePortfolio`), so they move with the
 * price stream the shell already opened rather than waiting for a read -- the drawer answers "what
 * have I got, right now", this list answers "how have I done", from one set of numbers.
 *
 * Someone else's profile shows the same rows from their opt-in public portfolio, without Sell: the
 * holdings are not yours to spend.
 */
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { useMemo, useState, type ReactNode } from "react";

import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "../coins/swap-model";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { ProfileListEnd, ProfileListNote, ProfilePositionRow } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import type { DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { holdingUsd, portfolioCoinOf } from "../app-home/desktop/desktop-home-model.ts";
import type { Portfolio } from "../app-home/portfolio";
import { priceOf, usePortfolioPrices } from "../app-home/portfolio/use-portfolio";
import { liveCoin } from "../app-home/portfolio/portfolio-model";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionCards } from "./PositionCards";
import type { Loadable } from "./use-profile-data";

const PAGE = 20;
type Position = DesktopPortfolioCoin & { usd: number | null };

function position(coin: PortfolioCoin, hidden: boolean): Position {
  const view = portfolioCoinOf(coin, hidden);
  const missing = hidden || view.gain ? view.gainMissing : { note: "Gain requires a current price and complete cost." };
  return { ...view, cost: coin.basis_complete ? view.cost : null, gainMissing: missing, usd: hidden ? null : holdingUsd(coin) };
}

function split(coins: readonly Position[]) {
  const big: Position[] = [];
  const small: Position[] = [];
  for (const coin of coins) {
    (coin.usd !== null && coin.usd < 1 ? small : big).push(coin);
  }
  big.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  return { big, small };
}

/** The list itself: the rows this page shows, then its own end. */
function PositionList({ coins, action, empty }: Readonly<{
  coins: readonly Position[];
  action?: (coin: DesktopPortfolioCoin) => ReactNode;
  empty: ReactNode;
}>) {
  const [shown, setShown] = useState(PAGE);
  const [dust, setDust] = useState(false);
  const [query, setQuery] = useState("");
  const { big, small } = useMemo(() => split(coins.filter((coin) =>
    (coin.symbol + " " + coin.name).toLowerCase().includes(query.toLowerCase().trim()))), [coins, query]);
  if (coins.length === 0) return <>{empty}</>;
  const expanded = dust || Boolean(query.trim());
  const showSmall = small.length > 0 && !expanded;
  const visible = expanded ? [...big, ...small] : big;
  const page = visible.slice(0, shown);
  return (
    <>
      {coins.length > 5 || query ? <TextField aria-label="Search positions" type="search" placeholder="Search positions" value={query} onChange={(event) => {
        setQuery(event.target.value);
        setShown(PAGE);
      }} /> : null}
      {!page.length && query ? <ProfileListNote>No matching positions.</ProfileListNote> : null}
      {page.map((coin) => <ProfilePositionRow action={action?.(coin)} coin={coin} holding={coin.amount} key={coin.key} />)}
      {visible.length > shown || showSmall ? (
        <ProfileListEnd>
          {visible.length > shown ? <KitButton onClick={() => setShown(shown + PAGE)} size="sm" variant="line">Show more</KitButton> : null}
          {showSmall
            ? <KitButton onClick={() => setDust(true)} size="sm" variant="text">Show {small.length} small</KitButton>
            : null}
        </ProfileListEnd>
      ) : null}
    </>
  );
}


export type PositionPortfolio = Pick<Portfolio, "coins" | "positions" | "hidden" | "retryHoldings" | "quickSell" | "holdingsMessage">;

function SellPosition({ name, control }: Readonly<{ name: string; control: ReturnType<Portfolio["quickSell"]> }>) {
  const run = useShellActions();
  const { swapCoin, ...sell } = control;
  if (!swapCoin || sell.disabled || sell.busy) return <PortfolioSell name={name} {...sell} />;
  return <KitButton size="sm" variant="line" onClick={() => run("openTrade", encodeTradeAction({ side: "sell", coin: swapCoin }))}>Sell</KitButton>;
}

export function OwnPositions({ portfolio, callsign, pnl }: Readonly<{ portfolio?: PositionPortfolio; callsign: string; pnl: Loadable<SocialPnl> }>) {
  if (!portfolio) return <ProfileListNote>Connect a wallet to see positions.</ProfileListNote>;
  if (portfolio.positions === "unavailable") return <ProfileListNote>
    <DiagnosticText message={portfolio.holdingsMessage ?? diagnosticMessage("Positions unavailable.")} /> <KitButton size="xs" variant="text" onClick={portfolio.retryHoldings}>Try again</KitButton>
  </ProfileListNote>;
  if (portfolio.positions === "pending" || !portfolio.coins) return <ProfileListNote>Reading your positions…</ProfileListNote>;
  return <>
    {!portfolio.hidden && pnl.status === "ready" ? <PositionCards callsign={callsign} coins={portfolio.coins} pnl={pnl.value} /> : null}
    <PositionList
    action={(coin) => <SellPosition name={coin.symbol} control={portfolio.quickSell(coin.key)} />}
    coins={portfolio.coins.map((coin) => position(coin, portfolio.hidden))}
    empty={<ProfileListEnd><KitButtonLink href={HOME_PATH} size="lg" variant="primary">Find your first coin</KitButtonLink></ProfileListEnd>}
  /></>;
}

export function PublicPositions({ name, portfolio, retry, hidden = false }: Readonly<{ name: string; retry?: () => void; hidden?: boolean; portfolio: Loadable<SocialPortfolio> }>) {
  const snapshot = portfolio.status === "ready" ? portfolio.value : null;
  const sync = snapshot?.wallet_sync?.status;
  const prices = usePortfolioPrices(sync === "ready" ? snapshot : null);
  if (sync === "syncing") return <ProfileListNote>Syncing their positions…</ProfileListNote>;
  if (portfolio.status === "error" || snapshot?.coins === null || (snapshot && sync !== "ready")) return <ProfileListNote>
    <DiagnosticText message={(portfolio.status === "error" && portfolio.message) || diagnosticMessage("Their positions could not load.")} /> {retry ? <KitButton size="xs" variant="text" onClick={retry}>Try again</KitButton> : null}
  </ProfileListNote>;
  if (!snapshot?.coins) return <ProfileListNote>Reading their positions…</ProfileListNote>;
  const coins = snapshot.coins.map((coin) => position(liveCoin(coin, priceOf(prices, coin)), hidden));
  return <PositionList coins={coins} empty={<ProfileListNote>{name} holds nothing right now.</ProfileListNote>} />;
}
