"use client";

import { useMemo, useState, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import { CoinRow } from "../../CoinRow.tsx";
import { DataList, NoMatches, RowGain } from "../../DataList.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { useListContent } from "../../list-restoration.ts";
import { Delta, type DeltaDir } from "../../kit/Delta.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import { amountWithReceived } from "../coin/holder-line.ts";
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

const PAGE = 20;
const COLUMNS = ["Coin", "Value · PnL"] as const;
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

/** The coin's whole PnL under its value, moving with the price. A dash keeps its line when it is not known. */
function Gain({ coin, pending }: Readonly<{ coin: Position; pending: boolean }>) {
  const { gain } = coin;
  const usd = gain ? SIGN[gain.dir] + gain.amount : null;
  if (gain && usd) {
    return <RowGain usd={<Delta digits dir={gain.dir} text={usd} />} pct={gain.pct ? <Delta digits dir={gain.dir} text={gain.pct} /> : null} />;
  }
  if (pending && !coin.gainMissing?.text) return <SkeletonText>+00.0%</SkeletonText>;
  return <span title={coin.gainMissing?.note}>{coin.gainMissing?.text ?? NO_VALUE}</span>;
}

function HeldRow({ coin, action, onOpen, pending }: Readonly<{ coin: Position; action?: ReactNode; onOpen?: (coin: Position) => void; pending: boolean }>) {
  return <CoinRow
    action={action}
    coin={{ type: coin.coinType, symbol: coin.symbol, icon: coin.logo, name: coin.name, verified: coin.verified, key: coin.toneKey ?? coin.key }}
    href={coin.href}
    note={<Gain coin={coin} pending={pending} />}
    onOpen={onOpen && (() => onOpen(coin))}
    sub={quantity(coin)}
    value={coin.value || NO_VALUE}
  />;
}

/** How much they hold and how much of it was sent, without the ticker the row already leads with. */
function quantity({ amount, received, symbol }: Position) {
  const count = (held: string) => held.endsWith(symbol) ? held.slice(0, -symbol.length).trim() : held;
  return amount && amountWithReceived(count(amount), received && count(received));
}

/** A coin they sold out of: the same columns, with "Sold" where a held coin has its value. */
function SoldRow({ asset, action }: Readonly<{ asset: PnlAsset; action?: ReactNode }>) {
  const { text, tone } = rowFigure(asset.total_usd);
  return <CoinRow
    action={action}
    coin={{ type: asset.coin_type, symbol: asset.symbol, icon: asset.icon_url }}
    href={assetPath(asset)}
    note={<RowGain usd={text} pct={assetReturn(asset)} />}
    noteTone={tone}
    sub={asset.invested_usd ? "Cost " + rowFigure(asset.invested_usd).text.replace("+", "") : undefined}
    value="Sold"
  />;
}

type ListState = Readonly<{ query: string; shown: number }>;
const START: ListState = { query: "", shown: PAGE };
type Row = Readonly<{ key: string; held: Position; sold?: never } | { key: string; sold: PnlAsset; held?: never }>;

type ListProps = Readonly<{
  coins: readonly Position[];
  /** The coins they sold out of, with what each made. They follow the held ones, best first. */
  sold?: readonly PnlAsset[];
  pending?: boolean;
  /** The trading record is still being read: the held coins stand, their PnL is on its way. */
  resultsPending?: boolean;
  /** Sell on your rows, the PnL card on someone else's. */
  action?: (coin: Position) => ReactNode;
  soldAction?: (asset: PnlAsset) => ReactNode;
  /** Opens a position's sheet from its row (yours). */
  onOpen?: (coin: Position) => void;
  empty: ReactNode;
  /** Under the rows, when their PnL could not be read. */
  notice?: ReactNode;
  hideSmallBalances: boolean;
  onHideSmallBalancesChange: (hidden: boolean) => void;
}>;

/** "Show more", and the small balances kept out of the way. */
function End({ more, dust, folded, onFold, notice }: Readonly<{ more?: () => void; dust: number; folded: boolean; onFold: (hidden: boolean) => void; notice?: ReactNode }>) {
  return <>
    {notice}
    {more ? <KitButton onClick={more} size="sm" variant="line">Show more</KitButton> : null}
    {dust ? <KitButton onClick={() => onFold(!folded)} size="sm" variant="text">{folded ? "Show" : "Hide"} {dust} small</KitButton> : null}
  </>;
}

/** Every coin they traded or hold, each with its whole PnL: what they hold first, then what they sold out of. */
export function PositionList({ coins, sold = [], pending = false, resultsPending = false, action, soldAction, onOpen, empty, notice, hideSmallBalances: folded, onHideSmallBalancesChange }: ListProps) {
  const [{ query, shown }, set] = useState(START);
  useListContent("profile:positions", { shown, query }, saved => set({ ...START, ...saved }), { restoreOnMount: true });
  const searching = Boolean(query.trim());
  const { big, small } = useMemo(() => split(matching(coins, query)), [coins, query]);
  const exits = useMemo(() => byResult(matching(sold, query)), [sold, query]);
  // A search looks through everything, small balances too.
  const held = folded && !searching ? big : [...big, ...small];
  const rows: Row[] = [...held.map(coin => ({ key: coin.key, held: coin })), ...exits.map(asset => ({ key: asset.coin_type, sold: asset }))];
  const dust = searching ? 0 : small.length;
  const more = rows.length > shown ? () => set({ query, shown: shown + PAGE }) : undefined;
  return <DataList
    action={Boolean(action)}
    columns={COLUMNS}
    empty={searching && (coins.length || sold.length) ? <NoMatches what="positions" onClear={() => set(START)} /> : empty}
    end={more || dust || (notice && rows.length) ? <End dust={dust} folded={folded} more={more} notice={notice} onFold={onHideSmallBalancesChange} /> : undefined}
    itemKey={row => row.key}
    items={rows.slice(0, shown)}
    label="Positions"
    pending={pending}
    row={row => row.held ? <HeldRow action={action?.(row.held)} coin={row.held} onOpen={onOpen} pending={resultsPending} /> : <SoldRow action={soldAction?.(row.sold)} asset={row.sold} />}
    search={{ placeholder: "Search positions", value: query, onChange: pending ? undefined : text => set({ query: text, shown: PAGE }) }}
  />;
}

/** The same frame before the first read. */
export function PositionListSkeleton({ action = false }: Readonly<{ action?: boolean }>) {
  return <DataList action={action} columns={COLUMNS} items={[]} itemKey={String} label="Positions" pending row={() => null} search={{ placeholder: "Search positions" }} />;
}
