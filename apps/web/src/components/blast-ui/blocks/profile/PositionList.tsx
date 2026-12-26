"use client";

import { useMemo, useState, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import { CoinRow } from "../../CoinRow.tsx";
import { DataList, NoMatches, type DataRowProps } from "../../DataList.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { useListContent } from "../../list-restoration.ts";
import { Delta, type DeltaDir } from "../../kit/Delta.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import { amountWithReceived } from "../coin/holder-line.ts";
import { rowFigure } from "./pnl-model.ts";
import { assetPath, assetReturn, byResult, INCOMPLETE } from "./trade-result.ts";

export type Position = DesktopPortfolioCoin & {
  usd: number | null;
  small: boolean;
  /** Blast checked who is behind the coin. */
  verified?: boolean;
  /** The full coin type, copied beside the ticker. */
  coinType?: string;
};

const PAGE = 20;
const COLUMNS = ["Coin", "Value · PnL", "PnL"] as const;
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

/** The coin's whole PnL. A dash keeps its line when it is not known. */
function gainOf({ gain, gainMissing, ...coin }: Position, pending: boolean): NonNullable<DataRowProps["result"]> {
  const under = coin.value || quantity(coin);
  if (gain) return { under, usd: <Delta digits dir={gain.dir} text={SIGN[gain.dir] + gain.amount} />, pct: gain.pct ? <Delta digits dir={gain.dir} text={gain.pct} /> : undefined };
  if (pending && !gainMissing?.text) return { under, usd: <SkeletonText>+00.0%</SkeletonText> };
  return { under, missing: true, usd: <span title={gainMissing?.note}>{gainMissing?.text ?? NO_VALUE}</span> };
}

/** `onPick`: the row takes its coin to the page's chart and form in place of its own page. */
function HeldRow({ coin, action, card, onOpen, onPick, picked, pending }: Readonly<{ coin: Position; action?: ReactNode; card?: ReactNode; pending: boolean; picked: boolean }> & Pick<ListProps, "onOpen" | "onPick">) {
  return <CoinRow
    action={action}
    beside={card}
    coin={{ type: coin.coinType, symbol: coin.symbol, icon: coin.logo, name: coin.name, verified: coin.verified, key: coin.toneKey ?? coin.key }}
    href={onPick ? undefined : coin.href}
    onOpen={onOpen && (() => onOpen(coin))}
    onSelect={onPick && (() => onPick(coin))}
    selected={onPick && picked}
    result={gainOf(coin, pending)}
    sub={quantity(coin)}
    value={coin.value || NO_VALUE}
  />;
}

/** How much they hold and how much of it was sent, without the ticker the row already leads with. */
function quantity({ amount, received, symbol }: Pick<Position, "amount" | "received" | "symbol">) {
  const count = (held: string) => held.endsWith(symbol) ? held.slice(0, -symbol.length).trim() : held;
  return amount && amountWithReceived(count(amount), received && count(received));
}

/** A coin they no longer hold: the same columns, with "Sold" where a held coin has its value, once the record proves it. */
function SoldRow({ asset, card }: Readonly<{ asset: PnlAsset; card?: ReactNode }>) {
  const { text, tone } = rowFigure(asset.total_usd);
  const known = asset.total_usd !== null;
  return <CoinRow
    beside={card}
    coin={{ type: asset.coin_type, symbol: asset.symbol, icon: asset.icon_url }}
    href={assetPath(asset)}
    noteTone={tone}
    result={known ? { under: "Sold", usd: text, pct: assetReturn(asset) ?? undefined } : { under: "Not held", missing: true, usd: <span title={INCOMPLETE.note}>{INCOMPLETE.text}</span> }}
    sub={asset.invested_usd ? "Cost " + rowFigure(asset.invested_usd).text.replace("+", "") : undefined}
    value={known ? "Sold" : "Not held"}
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
  /** Sell, on your rows. */
  action?: (coin: Position) => ReactNode;
  /** The coin's PnL card, one press from its row. */
  card?: (coinType: string) => ReactNode;
  /** Opens a position's sheet from its row (yours). */
  onOpen?: (coin: Position) => void;
  /** On a page with a chart and a form of its own: a row takes its coin there, and the list keeps to what is held. */
  onPick?: (coin: Position) => void;
  /** The coin type that page is on. */
  picked?: string;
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
export function PositionList({ coins, sold = [], pending = false, resultsPending = false, action, card, onOpen, onPick, picked, empty, notice, hideSmallBalances: folded, onHideSmallBalancesChange }: ListProps) {
  const [{ query, shown }, set] = useState(START);
  useListContent(onPick ? null : "profile:positions", { shown, query }, saved => set({ ...START, ...saved }), { restoreOnMount: true });
  const searching = Boolean(query.trim());
  const { big, small } = useMemo(() => split(matching(coins, query)), [coins, query]);
  const exits = useMemo(() => { const found = matching(sold, query); return [...byResult(found), ...found.filter(asset => asset.total_usd === null)]; }, [sold, query]);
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
    // Such a page puts the cash right under these rows.
    short={onPick ? 5 : undefined}
    row={row => row.held ? <HeldRow action={action?.(row.held)} card={card?.(row.key)} coin={row.held} onOpen={onOpen} onPick={onPick} picked={row.held.coinType !== undefined && row.held.coinType === picked} pending={resultsPending} /> : <SoldRow asset={row.sold} card={card?.(row.key)} />}
    search={{ placeholder: "Search positions", value: query, onChange: pending ? undefined : text => set({ query: text, shown: PAGE }) }}
  />;
}

/** The same frame before the first read. */
export function PositionListSkeleton({ action = false }: Readonly<{ action?: boolean }>) {
  return <DataList action={action} columns={COLUMNS} items={[]} itemKey={String} label="Positions" pending row={() => null} search={{ placeholder: "Search positions" }} />;
}
