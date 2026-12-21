"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useMemo, useState, type ReactNode } from "react";
import { EmptyState } from "../../EmptyState.tsx";
import { SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListEnd, ProfilePositionHead, ProfilePositionRow } from "./ProfileBoard.tsx";
import type { DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";

export type Position = DesktopPortfolioCoin & {
  usd: number | null;
  small: boolean;
  /** Blast checked who is behind the coin. */
  verified?: boolean;
  /** The full coin type, copied from the row's short address. */
  coinType?: string;
};

const PAGE = 20;
function split(coins: readonly Position[]) {
  const big: Position[] = [];
  const small: Position[] = [];
  for (const coin of coins) {
    (coin.small ? small : big).push(coin);
  }
  big.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  return { big, small };
}

function PositionSearch({ query = "", onChange }: Readonly<{ query?: string; onChange?: (text: string) => void }>) {
  return <FieldBox size="md" className={toolbar.control}>
    <SearchIcon />
    <FieldBoxInput aria-label="Search positions" type="search" placeholder="Search positions"
      disabled={!onChange} value={query} onChange={(event) => onChange?.(event.currentTarget.value)} />
  </FieldBox>;
}

export function PositionListSkeleton({ action = false }: Readonly<{ action?: boolean }>) {
  return <>
    <PositionSearch />
    <ProfilePositionHead action={action} />
    <SkeletonRows label="Loading positions" count={3} />
  </>;
}

/** The page's rows under their column labels. */
function PositionRows({ page, action, onOpen }: Readonly<{ page: readonly Position[]; action?: (coin: DesktopPortfolioCoin) => ReactNode; onOpen?: (coin: Position) => void }>) {
  if (!page.length) return null;
  const open = (coin: Position) => onOpen && (() => onOpen(coin));
  return <>
    <ProfilePositionHead action={!!action} />
    {page.map((coin) => <ProfilePositionRow action={action?.(coin)} coin={coin} coinType={coin.coinType} holding={coin.amount} key={coin.key} onOpen={open(coin)} verified={coin.verified} />)}
  </>;
}

/** The list itself: the rows this page shows, then its own end. */
export function PositionList({ coins, action, onOpen, empty, hideSmallBalances, onHideSmallBalancesChange }: Readonly<{
  coins: readonly Position[];
  action?: (coin: DesktopPortfolioCoin) => ReactNode;
  /** Opens a position's sheet from its row (yours). */
  onOpen?: (coin: Position) => void;
  empty: ReactNode;
  hideSmallBalances: boolean;
  onHideSmallBalancesChange: (hidden: boolean) => void;
}>) {
  const [shown, setShown] = useState(PAGE);
  const [query, setQuery] = useState("");
  useListContent("profile:positions", { shown, query }, saved => {
    setShown(saved.shown);
    setQuery(saved.query);
  }, { restoreOnMount: true });
  const { big, small } = useMemo(() => split(coins.filter((coin) =>
    (coin.symbol + " " + coin.name).toLowerCase().includes(query.toLowerCase().trim()))), [coins, query]);
  if (coins.length === 0) return <>{empty}</>;
  const expanded = !hideSmallBalances || Boolean(query.trim());
  const showSmall = small.length > 0 && !query.trim();
  const visible = expanded ? [...big, ...small] : big;
  const page = visible.slice(0, shown);
  return (
    <>
      <PositionSearch query={query} onChange={(text) => {
        setQuery(text);
        setShown(PAGE);
      }} />
      {!page.length && query.trim() ? <EmptyState icon={<SearchIcon />} title="No matching positions"
        action={<KitButton size="sm" onClick={() => setQuery("")}>Clear search</KitButton>} /> : null}
      <PositionRows action={action} onOpen={onOpen} page={page} />
      {visible.length > shown || showSmall ? (
        <ProfileListEnd>
          {visible.length > shown ? <KitButton onClick={() => setShown(shown + PAGE)} size="sm" variant="line">Show more</KitButton> : null}
          {showSmall
            ? <KitButton onClick={() => onHideSmallBalancesChange(!hideSmallBalances)} size="sm" variant="text">{hideSmallBalances ? "Show" : "Hide"} {small.length} small</KitButton>
            : null}
        </ProfileListEnd>
      ) : null}
    </>
  );
}
