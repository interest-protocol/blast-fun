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
import { useMemo, useState, type ReactNode } from "react";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { ProfileListEnd, ProfileListNote, ProfilePositionRow } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import type { DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import { portfolioCoinOf } from "../app-home/desktop/desktop-home-model.ts";
import { usePortfolio } from "../app-home/portfolio";
import { useQuickBuys } from "../app-home/use-home-controller";
import { usePayBalances } from "../app-home/use-home-rows";
import { useQuickBuy } from "../app-home/use-quick-buy";
import type { Loadable } from "./use-profile-data";

/** One page of the list, as the portfolio's own coins read pages it. */
const PAGE = 20;

/**
 * What counts as a small balance, ours and not the read's: under a dollar. The board folds these
 * away behind one row rather than ending a page of real positions with dust.
 */
const SMALL_USD = 1;

/** "$1,234.50" as a number, for the small-balance fold; an unpriced row is never small. */
function valueOf(coin: DesktopPortfolioCoin): number | null {
  const digits = coin.value.replace(/[^0-9.]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) ? value : null;
}

/** The held coins, biggest first; the wallet's own cash belongs to the drawer, so it is not a position. */
function positionsOf(coins: readonly DesktopPortfolioCoin[] | null): readonly DesktopPortfolioCoin[] | null {
  return coins === null ? null : coins.filter((coin) => coin.href !== undefined);
}

function split(coins: readonly DesktopPortfolioCoin[]) {
  const big: DesktopPortfolioCoin[] = [];
  const small: DesktopPortfolioCoin[] = [];
  for (const coin of coins) {
    const value = valueOf(coin);
    (value !== null && value < SMALL_USD ? small : big).push(coin);
  }
  return { big, small };
}

/** The list itself: the rows this page shows, then its own end. */
function PositionList({ coins, action, empty }: Readonly<{
  coins: readonly DesktopPortfolioCoin[];
  action?: (coin: DesktopPortfolioCoin) => ReactNode;
  empty: ReactNode;
}>) {
  const [shown, setShown] = useState(PAGE);
  const [dust, setDust] = useState(false);
  const { big, small } = useMemo(() => split(coins), [coins]);
  if (coins.length === 0) return <>{empty}</>;
  const page = big.slice(0, shown);
  return (
    <>
      {page.map((coin) => <ProfilePositionRow action={action?.(coin)} coin={coin} holding={coin.amount} key={coin.key} />)}
      {dust ? small.map((coin) => <ProfilePositionRow action={action?.(coin)} coin={coin} holding={coin.amount} key={coin.key} />) : null}
      {big.length > shown || (small.length > 0 && !dust) ? (
        <ProfileListEnd>
          {big.length > shown ? <KitButton onClick={() => setShown(shown + PAGE)} size="sm" variant="line">Show more</KitButton> : null}
          {small.length > 0 && !dust
            ? <KitButton onClick={() => setDust(true)} size="sm" variant="text">Show {small.length} small</KitButton>
            : null}
        </ProfileListEnd>
      ) : null}
    </>
  );
}

/**
 * Your own positions. The hook is this page's, as Home's is Home's: it shares the shell's reads and
 * the tab's one price socket, and signs a sale on the shared trade paths.
 */
export function OwnPositions({ trading }: Readonly<{ trading: boolean }>) {
  const [preset] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const { tap, runner: buyRunner } = useQuickBuy(quickBuys);
  const portfolio = usePortfolio({ quick: preset, quickBuys, tap, board: null, balances, trading });
  const coins = positionsOf(portfolio.desktop?.coins ?? null);
  if (coins === null) return <ProfileListNote>Reading your positions…</ProfileListNote>;
  return (
    <>
      <PositionList
        action={(coin) => <PortfolioSell name={coin.symbol} {...portfolio.quickSell(coin.key)} />}
        coins={coins}
        empty={
          <ProfileListEnd>
            <KitButtonLink href={HOME_PATH} size="lg" variant="primary">Find your first coin</KitButtonLink>
          </ProfileListEnd>
        }
      />
      {portfolio.runner}
      {buyRunner}
    </>
  );
}

/** Someone else's positions, from the public portfolio they opted into: the same rows, no Sell. */
export function PublicPositions({ name, portfolio }: Readonly<{ name: string; portfolio: Loadable<SocialPortfolio> }>) {
  const coins = useMemo(
    () => portfolio.status === "ready" ? (portfolio.value.coins ?? []).map((coin) => portfolioCoinOf(coin, false)) : null,
    [portfolio],
  );
  if (portfolio.status === "error") return <ProfileListNote>Their positions could not load.</ProfileListNote>;
  if (coins === null) return <ProfileListNote>Reading their positions…</ProfileListNote>;
  return <PositionList coins={coins} empty={<ProfileListNote>{name} holds nothing right now.</ProfileListNote>} />;
}
