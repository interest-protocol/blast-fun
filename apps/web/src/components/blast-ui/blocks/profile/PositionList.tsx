"use client";

import { useMemo, useState, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { DataList, DataRow, ListSwitch, RowGain } from "../../DataList.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { SearchIcon } from "../../Icons.tsx";
import { useListContent } from "../../list-restoration.ts";
import { Delta, type DeltaDir } from "../../kit/Delta.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import { useBefore } from "../home/use-before.ts";
import { rowFigure } from "./pnl-model.ts";
import { assetPath, assetReturn, byResult } from "./trade-result.ts";

export type Position = DesktopPortfolioCoin & {
  usd: number | null;
  small: boolean;
  /** Blast checked who is behind the coin. */
  verified?: boolean;
  /** The full coin type, copied beside the ticker. */
  coinType?: string;
};

type Asset = SocialPnl["assets"][number];

const PAGE = 20;
const VIEWS = [{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }] as const;
type View = (typeof VIEWS)[number]["value"];
const COLUMNS = { open: ["Coin", "Value · PnL"], closed: ["Coin", "PnL"] } as const;
const SIGN: Readonly<Record<DeltaDir, string>> = { up: "+", down: "−", flat: "" };

function matching<T extends Readonly<{ symbol: string; name?: string }>>(rows: readonly T[], query: string) {
  const term = query.toLowerCase().trim();
  return term ? rows.filter(row => (row.symbol + " " + (row.name ?? "")).toLowerCase().includes(term)) : rows;
}

/** The holdings worth a row first, dearest on top, then the dust. */
function split(coins: readonly Position[]) {
  const big = coins.filter(coin => !coin.small).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  return { big, small: coins.filter(coin => coin.small) };
}

/**
 * A coin they no longer hold. A tracked amount is capped at the current holding, so a zero needs a
 * reconciled coin before it proves an exit, even when another coin has missing history.
 */
function sold(asset: Asset) {
  return asset.tracked_balance === "0" && asset.unrealized_usd === "0.00" && asset.total_usd !== null;
}

/** A coin type copies from its ticker. Core coins (SUI, USDC…) read by name alone, as in the Swap picker. */
export function coinCopy(coinType: string | null | undefined, symbol: string) {
  return coinType && !coreCoin(coinType) ? { value: coinType, label: `Copy the ${symbol} coin address` } : undefined;
}

/** The gain under the value, moving with the price. A dash keeps its line when the cost is not known. */
function Gain({ coin }: Readonly<{ coin: Position }>) {
  const { gain } = coin;
  const usd = gain ? SIGN[gain.dir] + gain.amount : null;
  const before = useBefore({ tick: gain?.tick, change: gain?.pct ? { text: gain.pct } : null, marketCap: usd });
  if (gain && usd) {
    const live = { dir: gain.dir, tick: gain.tick ?? 0, digits: true, flash: true };
    return <RowGain usd={<Delta {...live} before={before.marketCap} text={usd} />} pct={gain.pct ? <Delta {...live} before={before.change} text={gain.pct} /> : null} />;
  }
  return <span title={coin.gainMissing?.note}>{coin.gainMissing?.text ?? NO_VALUE}</span>;
}

function OpenRow({ coin, action, onOpen }: Readonly<{ coin: Position; action?: ReactNode; onOpen?: (coin: Position) => void }>) {
  return <DataRow
    action={action}
    copy={coinCopy(coin.coinType, coin.symbol)}
    href={coin.href}
    mark={<CoinMark showInitial size={40} coin={{ key: coin.toneKey ?? coin.key, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.logo ?? null }} />}
    name={coin.symbol}
    note={<Gain coin={coin} />}
    onOpen={onOpen && (() => onOpen(coin))}
    sub={quantity(coin)}
    title={coin.name}
    value={coin.value || NO_VALUE}
    verified={coin.verified}
  />;
}

/** How much they hold, without the ticker the row already leads with. */
function quantity({ amount, symbol }: Position) {
  return amount?.endsWith(symbol) ? amount.slice(0, -symbol.length).trim() : amount;
}

function ClosedRow({ asset, action }: Readonly<{ asset: Asset; action?: ReactNode }>) {
  const { text, tone } = rowFigure(asset.total_usd);
  const change = assetReturn(asset);
  return <DataRow
    action={action}
    copy={coinCopy(asset.coin_type, asset.symbol)}
    href={assetPath(asset)}
    mark={<CoinMark showInitial size={40} coin={{ key: asset.coin_type, coinType: asset.coin_type, symbol: asset.symbol, iconUrl: asset.icon_url }} />}
    name={asset.symbol}
    note={change}
    noteTone={tone}
    sub={asset.invested_usd ? "Cost " + rowFigure(asset.invested_usd).text.replace("+", "") : "Sold out"}
    tone={tone}
    value={text}
  />;
}

const NO_EXITS = <EmptyState compact title="No closed positions" />;

type ListState = Readonly<{ view: View; query: string; shown: number }>;
const START: ListState = { view: "open", query: "", shown: PAGE };

type ListProps = Readonly<{
  coins: readonly Position[];
  /** Every coin traded since launch with its result: the ones no longer held are the Closed rows. */
  closed?: readonly Asset[];
  pending?: boolean;
  /** Sell on your rows, the PnL card on someone else's. */
  action?: (coin: Position) => ReactNode;
  closedAction?: (asset: Asset) => ReactNode;
  /** The trading record is still being read, which is all that Closed waits for. */
  closedPending?: boolean;
  closedEmpty?: ReactNode;
  /** Opens a position's sheet from its row (yours). */
  onOpen?: (coin: Position) => void;
  empty: ReactNode;
  hideSmallBalances: boolean;
  onHideSmallBalancesChange: (hidden: boolean) => void;
}>;

/** "Show more", and the small balances kept out of the way. */
function End({ more, dust, folded, onFold }: Readonly<{ more?: () => void; dust: number; folded: boolean; onFold: (hidden: boolean) => void }>) {
  return <>
    {more ? <KitButton onClick={more} size="sm" variant="line">Show more</KitButton> : null}
    {dust ? <KitButton onClick={() => onFold(!folded)} size="sm" variant="text">{folded ? "Show" : "Hide"} {dust} small</KitButton> : null}
  </>;
}

/** What someone holds and what they sold out of, in one frame: the switch moves nothing under it. */
export function PositionList({ coins, closed = [], pending = false, action, closedAction, closedPending = false, closedEmpty = NO_EXITS, onOpen, empty, hideSmallBalances: folded, onHideSmallBalancesChange }: ListProps) {
  const [{ view, query, shown }, set] = useState(START);
  const change = (next: Partial<ListState>) => set(current => ({ ...current, shown: PAGE, ...next }));
  useListContent("profile:positions", { view, shown, query }, saved => set({ ...START, ...saved }), { restoreOnMount: true });
  const searching = Boolean(query.trim());
  const { big, small } = useMemo(() => split(matching(coins, query)), [coins, query]);
  const gone = useMemo(() => closed.filter(sold), [closed]);
  const exits = useMemo(() => byResult(matching(gone, query)), [gone, query]);
  /** `all` is what a search looks through. With nothing there, the reason stands, whatever was typed. */
  const list = (all: readonly unknown[], total: number, dust: number, none: ReactNode, pending: boolean) => ({
    label: "Positions",
    columns: COLUMNS[view],
    // Kept whether or not a row has one, so no figure moves between Open and Closed, or as rows arrive.
    action: Boolean(action),
    pending,
    search: { placeholder: "Search positions", value: query, onChange: pending ? undefined : (text: string) => change({ query: text }) },
    filter: <ListSwitch aria-label="Positions shown" items={VIEWS} value={view} onValueChange={next => change({ view: next })} />,
    empty: searching && all.length ? <EmptyState compact icon={<SearchIcon />} title="No matching positions" action={<KitButton size="sm" onClick={() => change({ query: "" })}>Clear search</KitButton>} /> : none,
    end: total > shown || dust ? <End dust={dust} folded={folded} more={total > shown ? () => set({ view, query, shown: shown + PAGE }) : undefined} onFold={onHideSmallBalancesChange} /> : undefined,
  });
  if (view === "closed") return <DataList {...list(gone, exits.length, 0, closedEmpty, closedPending)}
    items={exits.slice(0, shown)} itemKey={asset => asset.coin_type} row={asset => <ClosedRow action={closedAction?.(asset)} asset={asset} />} />;
  // A search looks through everything held, small balances too.
  const held = folded && !searching ? big : [...big, ...small];
  return <DataList {...list(coins, held.length, searching ? 0 : small.length, empty, pending)}
    items={held.slice(0, shown)} itemKey={coin => coin.key} row={coin => <OpenRow action={action?.(coin)} coin={coin} onOpen={onOpen} />} />;
}

/** The same frame before the first read. */
export function PositionListSkeleton({ action = false }: Readonly<{ action?: boolean }>) {
  return <DataList action={action} columns={COLUMNS.open} items={[]} itemKey={String} label="Positions" pending row={() => null}
    search={{ placeholder: "Search positions" }}
    filter={<ListSwitch aria-label="Positions shown" disabled items={VIEWS} value="open" onValueChange={() => {}} />} />;
}
