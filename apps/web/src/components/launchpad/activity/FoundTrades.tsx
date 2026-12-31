"use client";

import { memo, useContext, useState } from "react";
import { exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { walletTags, inOrder } from "#web/components/blast-ui/blocks/coin/person-tags.ts";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { tagSentence } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";
import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { CompactTradeList } from "./CompactTradeList.tsx";
import { partOfAddress, useFoundWallets } from "./found-wallets.ts";
import { CLEAR, findsTrader, goesBy, matchesFill } from "./inspection.ts";
import { dollarsOf, factsOf, tradeSearch, type PadTradeRow } from "./pad-trades.ts";
import { PAGE_ROWS, PoolHistoryMore } from "./PoolHistoryMore.tsx";
import { tradeDid } from "./trade-did.ts";
import { useInspection, usePublishTrades, useSmartWallets, type TradeView } from "./trade-view.ts";
import { TradeListSkeleton, TradeRow, type TradeExplorer, type TradeRowFacts, type TradeRowState } from "./TradeRow.tsx";
import { tradeWorth, filledAt } from "./trade-worth.ts";
import { useSettledSuiName } from "./settled-sui-name.ts";
import { useRowTrader, useTradeNames } from "./trader-names.ts";
import type { Who } from "./who-shows.ts";
import { TooManyFollowed, useFollowingList } from "./following-lists.ts";
import { TRADES_PAGE, useKeepsTrades, useTradePages } from "./use-pad-trades.ts";

export type FoundUnits = Readonly<{
  symbol: string; decimals: number | null;
  /** The coin its curve is paid in; a pool's trades may be paid in another. */
  quote: Readonly<{ symbol: string; decimals: number | null }>;
}>;

/** A row flung past is not read. */
const SEEN_MS = 150;
const FILL_BUDGET = 1_000;
const WALLET = /^0x[0-9a-f]{64}$/;

/**
 * Whether the page's filters are answered from the coin's whole history. Without a filter, or from a server that does not
 * keep it, the list shows the trades the page has. Whose trades are by people the viewer follows only the server can say,
 * so without its answer that list says it could not load. `named`: the page's own trades come with the names shown then.
 */
export function useSearchesTrades(named = false): boolean {
  const view = useInspection();
  const every = useKeepsTrades(view?.launch), followed = useFollowingList("trades", view?.launch);
  if (view?.filters.cohort === "following") return !!view.launch && (followed || !named);
  return every && !!view && (view.filters !== CLEAR || view.size > 1);
}

function foundFacts(row: PadTradeRow, { units, supply, smart, explorer, profile }: Readonly<{
  units: FoundUnits; supply: MarketCapSupply | null | undefined; smart: ReadonlySet<string>; explorer: TradeExplorer; profile: TradeRowFacts["profile"];
}>): TradeRowFacts {
  const usd = dollarsOf(row), dollars = exactDecimal(usd), coins = exactAtoms(row.coin_amount, units.decimals);
  const paid = row.venue === "curve" ? { atoms: row.quote_amount, ...units.quote } : null;
  const quote = paid && exactAtoms(paid.atoms, paid.decimals);
  const tags = walletTags(row.labels), known = row.trader && smart.has(row.trader) ? inOrder([...tags, "smart-money"]) : tags;
  return {
    position: row.position, side: row.side, timestampMs: row.timestamp_ms, digest: row.digest, explorer, usd,
    value: usd ? readableUsd(usd) : quote ? compactTradeValue(quote, units.quote.symbol) : "—",
    at: dollars && coins?.n ? filledAt(dollars, coins, supply) : null,
    did: tradeDid(factsOf(row, units.decimals), { usd: dollars, coins }),
    coins: { atoms: row.coin_amount, decimals: units.decimals, symbol: units.symbol }, paid,
    profile, wallet: row.trader, tags: known, tagged: tagSentence(known),
  };
}

/** What the filters keep of the trades the server found. */
function useMatches(view: TradeView, minute: number, supply: MarketCapSupply | null | undefined, decimals: number | null) {
  const { filters, size, audience } = view;
  const found = useFoundWallets(filters.find);
  const mine = [...audience.mine].filter(who => WALLET.test(who));
  const account = useContext(SocialAccountContext)?.account, linked = mine.every(who => account?.wallets.some(({ address }) => address === who));
  // `cafe` may be somebody's name and a part of anybody's address, which only the page can look for: in everybody's trades.
  const search = tradeSearch(filters, size, { mine, linked, found: found.byName && partOfAddress(filters.find) ? [] : found.wallets }, minute);
  const wallets = new Set(found.wallets);
  const units = supply && exactAtoms(supply.atoms, supply.decimals);
  return { found, search, /** `all`: the server was asked something else, so nothing is taken from its word. */ matches(row: PadTradeRow, all = false) {
    const named = !!row.trader && wallets.has(row.trader), asked = all ? { ...filters, minUsd: filters.minUsd ?? (size > 1 && !filters.find ? String(size) : undefined) } : search.rest;
    return matchesFill({
      id: row.position, timestampMs: row.timestamp_ms, address: row.trader, side: row.side, usd: dollarsOf(row), atoms: row.coin_amount, decimals, labels: row.labels,
    }, named ? { ...asked, find: "" } : asked, audience, units);
  } };
}

/**
 * The trades the filters find in the coin's whole history, newest first. `head`: the newest trade the page knows, whoever
 * made it: the search is read again when there is another.
 */
export function FoundTrades(props: Omit<ListProps, "view">) {
  const view = useInspection();
  return view && <FoundList {...props} view={view} />;
}

type ListProps = Readonly<{
  view: TradeView; /** The newest listed trade by one of these wallets, or by anybody. */ headOf: (wallets: ReadonlySet<string> | null) => string | null; units: FoundUnits; explorer: TradeExplorer;
  /** The dollars of the coin's latest trades of any kind: what a big one is measured against. */
  sample: readonly (string | null)[];
}>;

const NO_ROWS: readonly PadTradeRow[] = [];

/**
 * Of the trades that a name's wallets made, those the server says were made under it, and the viewer's own. Its wallets
 * may have traded before they were that person's, so until the server says, a trade is left out. Letters that are also part
 * of an address find its trades as well, unless an `@` says they are a name.
 */
function useUnderName(rows: readonly PadTradeRow[], { byName, failed, retry, pending, nobody }: ReturnType<typeof useFoundWallets>, find: string) {
  const { owns } = useOwnAmounts();
  const trades = (byName ? rows : NO_ROWS).filter(row => !owns(row.trader)).map(row => ({ position: row.position, wallet: row.trader, timestampMs: row.timestamp_ms }));
  const names = useTradeNames(trades);
  const theirs = new Set(trades.filter(trade => goesBy(names.nameOf(trade)?.callsign ?? null, find)).map(({ position }) => position));
  return {
    /** Who the search says made a trade. Undefined where it asked nothing. */
    whoOf: (row: PadTradeRow) => theirs.has(row.position) ? names.nameOf({ wallet: row.trader, timestampMs: row.timestamp_ms }) ?? undefined : undefined,
    rows: rows.filter(row => !byName || owns(row.trader) || theirs.has(row.position) || findsTrader(find, row.trader)),
    /** The search as a whole: who has the name, and which trades are theirs. */
    found: { nobody, failed: failed || names.failed, retry: failed ? retry : names.retry, pending: pending || names.pending },
  };
}

/** Whether the search failed, and whether what is on screen still answers another one. */
function stateOf(found: Pick<ReturnType<typeof useFoundWallets>, "failed" | "retry" | "nobody" | "pending">, { rows, standIn, pending, error, retry }: Pick<ReturnType<typeof useTradePages>, "rows" | "standIn" | "pending" | "error" | "retry">) {
  if (found.failed) return { failure: { retry: found.retry, error: null }, switching: false };
  if (error && !rows) return { failure: { retry, error }, switching: false };
  return { failure: undefined, switching: !found.nobody && (found.pending || pending || standIn) };
}

/** Why there is no list to show at all, whatever trades come. */
const noList = ({ nobody }: ReturnType<typeof useFoundWallets>, error: unknown, find: string) =>
  nobody ? `Nobody named “${find}” shows their trades` : error instanceof TooManyFollowed ? error.message : null;

/** Whose trades are asked for: until one of them trades there is nothing new to find. Empty: anybody's. */
const whoTrades = ({ sources }: ReturnType<typeof useMatches>["search"], { audience }: TradeView): ReadonlySet<string> =>
  sources.some(source => source.following) ? audience.following : new Set(sources.flatMap(({ trader, own }) => own ?? trader ?? []));

function FoundList({ view, headOf, units, explorer, sample }: ListProps) {
  const supply = useContext(ChartMarketCapSupply), smart = useSmartWallets();
  // "Last hour" moves on with the clock.
  const minute = useCommitMinute();
  const { found, search, matches } = useMatches(view, minute, supply, units.decimals);
  const who = whoTrades(search, view);
  const pages = useTradePages(view.launch, search, { enabled: !found.pending && !found.nobody && !found.failed, head: headOf(who.size ? who : null), limit: TRADES_PAGE });
  const { filters } = view, ownUnread = ownKeys(useContext(SocialAccountContext)) === null;
  const { rows: read, standIn, older } = pages;
  const [shown, setShown] = useState({ of: view.filters, limit: PAGE_ROWS });
  if (shown.of !== view.filters) setShown({ of: view.filters, limit: PAGE_ROWS });
  const { limit } = shown;
  const [seen, observe] = useRowsInView(true, SEEN_MS);
  const under = useUnderName(found.nobody ? NO_ROWS : (read ?? NO_ROWS).filter(row => matches(row, standIn)), found, filters.find), { rows } = under;
  usePublishTrades(standIn ? null : read ?? null, row => foundFacts(row, { units, supply, smart, explorer, profile: under.whoOf(row) }));
  const { failure, switching: reading } = stateOf(under.found, pages);
  // Whose wallets the viewer has is not read yet: that is no answer, least of all everybody's trades.
  const switching = reading || (filters.cohort === "mine" && !search.sources.length && ownUnread);
  if (switching && !rows.length) return <TradeListSkeleton />;
  const none = noList(found, pages.error, filters.find);
  if (none) return <EmptyState compact title={none} action={<KitButton size="sm" onClick={view.reset}>Clear filters</KitButton>} />;
  return <CompactTradeList sample={sample} side={row => row.side} usd={dollarsOf} did={row => row.action !== null}
    visibility={{ rows, inspection: { view, matches: row => matches(row) }, hideSmallTrades: false, onlySmall: false, showSmall: () => {}, allows: row => matches(row) }}
    switching={switching} failure={failure} columns={{ worth: tradeWorth(supply), symbol: units.symbol }}
    page={{ limit, footer: visible => <PoolHistoryMore visible={visible} limit={limit} reveal={() => setShown({ of: view.filters, limit: limit + PAGE_ROWS })}
      history={{ onReading: () => {}, scanned: pages.pages * TRADES_PAGE, budget: FILL_BUDGET, ...older }} /> }}>
    {(row, state) => <FoundRow key={row.position} {...state} row={row} units={units} explorer={explorer} observe={observe} seen={seen?.has(row.position) ?? false} searched={under.whoOf(row)} />}
  </CompactTradeList>;
}

const FoundRow = memo(function FoundRow({ row, units, explorer, observe, seen, searched, ...state }: TradeRowState & Readonly<{
  row: PadTradeRow; units: FoundUnits; explorer: TradeExplorer; seen: boolean; /** Who the search found it by. */ searched: Who; observe: (row: HTMLElement | null) => (() => void) | undefined;
}>) {
  const supply = useContext(ChartMarketCapSupply), smart = useSmartWallets();
  const { position, trader, timestamp_ms: timestampMs, venue, side } = row;
  const asked = useRowTrader({ actor: trader, timestampMs, position, kind: `${venue === "curve" ? "curve" : "venue"}_${side}` }, seen), profile = asked === undefined ? searched : asked;
  const name = useSettledSuiName(trader, timestampMs, seen && profile === null);
  return <TradeRow {...state} observe={observe} name={name} {...foundFacts(row, { units, supply, smart, explorer, profile })} />;
});
