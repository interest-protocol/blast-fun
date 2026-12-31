"use client";

import { createContext, useContext, useEffect, useMemo } from "react";
import { exactAtoms } from "@blast/core/web/exact-amount.ts";
import type { WalletConcept } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { tagSentence } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";
import { NOBODY, useFollowedAt } from "#web/components/charts/kline/followed-traders.ts";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import type { ChartTraderMarks } from "../chart/chart-focus.ts";
import { CLEAR, matchesFill, type Audience, type Fill, type Filters } from "./inspection.ts";
import { DEFAULT_TRADE_SIZE, type TradeSize } from "./trade-size.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

export type OpenTrader = Readonly<{ address: string; name: string }>;
/** What the page's own list already says about the open trader. */
export type LoadedTrader = Readonly<{ address: string; tags: readonly WalletConcept[]; /** Why they carry them. */ tagged: string; rows: readonly TradeRowFacts[] }>;
export type TraderCohortLabel = "whale" | "sniper";

/** How far down the trades somebody has read, and the newest trade that was there when they left the top. */
type Place = Readonly<{ top: number; anchor: string | null }>;
export type FeedPlace = Readonly<{ read: () => Place; keep: (place: Place) => void }>;
export const TOP: Place = { top: 0, anchor: null };
export function feedPlace(): FeedPlace {
  let place = TOP;
  return { read: () => place, keep: next => { place = next; } };
}

export type TradeView = Readonly<{
  /** The coin whose whole wallet history Blast has; null where only the loaded trades are known. */
  coin: string | null;
  /** The coin on the page, whichever it is. */
  type: string | null;
  /** The launch or sale whose every trade blast-infra keeps; null for a coin launched elsewhere. */
  launch: string | null;
  /** The page where `?activity=` opens on one trade; null where nothing does. */
  page: string | null;
  feedPlace: FeedPlace;
  filters: Filters;
  audience: Audience;
  /** `jump`: also bring the Trades tab forward. */
  apply: (next: Filters, jump?: boolean) => void;
  reset: () => void;
  /** Counts the jumps, so the tabs can answer each one once. */
  request: number;
  size: TradeSize;
  setSize: (size: TradeSize) => void;
  /** Labels some listed trader carries: only those become filters. */
  labels: ReadonlySet<TraderCohortLabel>;
  seeLabels: (seen: readonly TraderCohortLabel[]) => void;
  trader: OpenTrader | null;
  closeTrader: () => void;
  loaded: LoadedTrader | null;
  publishLoaded: (trader: LoadedTrader | null) => void;
  /** The page's own trades of one more wallet, for a tab that has no other: `watch` names it. */
  watched: LoadedTrader | null;
  watch: (address: string | null) => void;
  publishWatched: (trader: LoadedTrader) => void;
  mark: (marks: ChartTraderMarks | null) => void;
  /** The coin's circulating supply, told by its list: the open trader sits outside the chart's own provider. */
  supply: MarketCapSupply | null | undefined;
  seeSupply: (supply: MarketCapSupply | null | undefined) => void;
}>;

export const TradeViewContext = createContext<TradeView | null>(null);
export const useInspection = () => useContext(TradeViewContext);

const FIXED_SIZE = { size: DEFAULT_TRADE_SIZE, setSize: () => {} };

const NO_WALLETS: ReadonlySet<string> = new Set();
/** The wallets on the site's Smart Money list, in lower case. */
export const useSmartWallets = () => useInspection()?.audience.smart ?? NO_WALLETS;

/** The smallest trade the coin's lists show: one setting for the page. */
export function useTradeSize(): Pick<TradeView, "size" | "setSize"> {
  return useInspection() ?? FIXED_SIZE;
}

/**
 * The trades the page's filters keep, or null while none is on. A size over $1 is one of them: it needs known dollars.
 * `naming`: who made them is still being asked, so what is missing may yet come.
 */
export function useFillFilter<Row>(rows: readonly Row[], describe: (row: Row) => Fill, following?: ReadonlySet<string>) {
  const view = useInspection();
  const byFollowed = view?.filters.cohort === "following", people = following ?? view?.audience.following ?? NOBODY;
  // `describe` is new each render; the rows say when there is another trade to ask about.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dated = useMemo(() => byFollowed ? rows.map(describe) : [], [byFollowed, rows]);
  const { isFollowed, asking } = useFollowedAt(dated, people, byFollowed);
  const supply = useContext(ChartMarketCapSupply);
  if (!view || (view.filters === CLEAR && view.size <= 1)) return null;
  const units = supply && exactAtoms(supply.atoms, supply.decimals);
  const audience = following ? { ...view.audience, following } : view.audience;
  const least = view.size > 1 ? { ...CLEAR, minUsd: String(view.size) } : CLEAR;
  return { view, naming: asking, matches(row: Row) {
    const fill = describe(row);
    if (byFollowed && fill.address !== null && !isFollowed(fill.address, fill.timestampMs)) return false;
    return matchesFill(fill, view.filters, audience, units) && matchesFill(fill, least, audience);
  } };
}

function tradesBy(address: string, rows: readonly TradeRowFacts[]): LoadedTrader {
  const own = rows.filter(row => row.wallet?.toLowerCase() === address);
  const labelled = own.find(row => row.tags?.length), tags = labelled?.tags ?? [];
  return { address, tags, tagged: labelled?.tagged ?? tagSentence(tags), rows: own };
}

/** Tells the open trader's panel what the list already holds about them, and the filters which labels there are. Null: another list tells them. */
export function usePublishTrades<Row extends { position: string }>(rows: readonly Row[] | null,
  facts: (row: Row) => TradeRowFacts) {
  const view = useInspection();
  const supply = useContext(ChartMarketCapSupply);
  const address = view?.trader?.address;
  const seeSupply = view?.seeSupply;
  useEffect(() => { seeSupply?.(supply); }, [seeSupply, supply]);
  const publish = view?.publishLoaded, see = view?.seeLabels;
  useEffect(() => {
    if (!rows) return;
    const seen = new Set(rows.flatMap(row => facts(row).tags ?? []));
    see?.((["whale", "sniper"] as const).filter(label => seen.has(label)));
    // `facts` reads the same page figures as the rows and is new each render; the rows say when there is something to tell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, see]);
  useEffect(() => {
    if (address && rows) publish?.(tradesBy(address, rows.map(facts)));
    // A supply that arrives late changes every row's market cap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, address, publish, supply]);
  const watched = view?.watched?.address, publishWatched = view?.publishWatched;
  useEffect(() => {
    if (watched && rows) publishWatched?.(tradesBy(watched, rows.map(facts)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, watched, publishWatched, supply]);
}
