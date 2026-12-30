"use client";

import { normalizeStructTag } from "@mysten/sui/utils";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { divideExact, exactAtoms, exactDecimal, exactText } from "@blast/core/web/exact-amount.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { ConceptCorner } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { BackButton } from "#web/components/blast-ui/PageBack.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { PostFollow } from "#web/components/social/post/PostFollow.tsx";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { filledAt, tradeWorth } from "./trade-worth.ts";
import { tradeListClass, TradeColumns, TradeHead, TradeListSkeleton, TradeRow, TradeRows, type TradeRowFacts } from "./TradeRow.tsx";
import { useInspection, type OpenTrader } from "./trade-view.ts";
import styles from "./TraderPanel.module.css";

type Fill = WalletTrades["trades"][number];
type Totals = NonNullable<WalletTrades["summary"]>;

/** One wallet's public page: who they are, what they hold and what they made. */
function useWallet(address: string) {
  const hidden = useHidesOwn()(address);
  const read = useQuery({ ...walletPageQuery(address), enabled: !hidden }, useAppQueryClient());
  return { hidden, pending: !hidden && read.isPending, page: hidden || read.isError ? undefined : read.data };
}

/** Every trade Blast has for this wallet in this coin, newest first, with the totals over all of them. */
function useHistory(address: string, coin: string | null) {
  const type = coin && normalizeStructTag(coin);
  const read = useInfiniteQuery({
    queryKey: ["coin-wallet-fills", type, address],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, undefined, type!),
    getNextPageParam: page => page.next,
    enabled: type !== null,
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  }, useAppQueryClient());
  const pages = read.data?.pages;
  const fills = useMemo(() => [...new Map(pages?.flatMap(page => page.trades).map(fill => [fill.id, fill])).values()], [pages]);
  return { read, fills, totals: pages?.[0]?.summary };
}

const fillUsd = (fill: Fill) => executionUsd(fill.usd_value ?? undefined, fill.quote_type, exactAtoms(fill.quote_atoms, fill.quote_decimals));

function historyFacts(fill: Fill, address: string, supply: MarketCapSupply | null | undefined, explorer: TradeRowFacts["explorer"]): TradeRowFacts {
  const usd = fillUsd(fill), coins = exactAtoms(fill.coin_atoms, fill.decimals);
  return {
    position: fill.id, side: fill.kind === "trade_buy" ? "buy" : "sell", timestampMs: Number(fill.timestamp_ms),
    value: usd ? readableUsd(usd) : "—", usd, at: usd && coins?.n ? filledAt(exactDecimal(usd)!, coins, supply) : null, did: null,
    coins: { atoms: fill.coin_atoms, decimals: fill.decimals, symbol: fill.symbol },
    paid: fill.quote_atoms ? { atoms: fill.quote_atoms, decimals: fill.quote_decimals, symbol: fill.quote_symbol ?? fill.quote_type.split("::").at(-1)! } : null,
    profile: null, wallet: address, digest: fill.digest, explorer, gross: fill.settlement === "gross",
  };
}

/** Dollars per whole coin over one side's trades, exact; null while any part is not known. */
function averageUsd(total: Totals[number] | undefined) {
  const usd = exactDecimal(total?.usd_value), coins = exactAtoms(total?.coin_atoms, total?.decimals ?? null);
  const price = usd && coins?.n ? divideExact(usd, coins) : null;
  return price && { price: exactText(price), usd: usd!, coins: coins! };
}

/** Positions include transfers and full exits. Never infer a balance or a profit from the trade rows. */
function position(page: WalletPageAnswer | undefined, coin: string | null, bought: string | null | undefined) {
  const type = coin && normalizeStructTag(coin);
  const holding = page?.coins?.find(item => item.coin_type === type);
  const balance = page?.coins ? holding?.balance ?? "0" : null;
  const asset = page?.pnl.assets.find(item => item.coin_type === type);
  const pnl = page?.pnl.wallet_sync.status === "ready" && asset && asset.tracked_balance === balance ? asset.total_usd : null;
  return { value: balance === "0" ? "$0" : holding?.value_usd ? readableUsd(holding.value_usd) : null, ...profitOf(pnl, bought) };
}

/** `+$1,318 (+42.1%)`: the share is of what they paid, and left out while that is not known. */
function profitOf(pnl: string | null | undefined, bought: string | null | undefined) {
  const move = exactDecimal(pnl?.replace(/^-/, ""));
  if (!pnl || !move) return { profit: null, tone: undefined };
  if (!move.n) return { profit: "$0", tone: undefined };
  const down = pnl.startsWith("-"), sign = down ? "−" : "+", cost = exactDecimal(bought);
  const share = cost?.n ? divideExact({ n: move.n * 100n, scale: move.scale }, cost, 1) : null;
  return { profit: sign + readableUsd(exactText(move)) + (share ? " (" + sign + exactText(share) + "%)" : ""), tone: down ? "down" : "up" };
}

function useTraderIdentity({ address, name }: OpenTrader) {
  const { page } = useWallet(address);
  const loaded = useInspection()?.loaded;
  const own = loaded?.address === address ? loaded : null;
  const profile = own?.rows.find(row => row.profile)?.profile ?? null;
  const callsign = profile?.callsign ?? page?.callsign ?? null;
  return { callsign, name: callsign ?? name, avatarUrl: profile?.avatarUrl ?? null, tags: own?.tags ?? [], tagged: own?.tagged, onPage: own?.rows ?? [] };
}

/** Their face, tags and name: the same three as in every row they are in. */
export function TraderName({ trader }: Readonly<{ trader: OpenTrader }>) {
  const { callsign, name, avatarUrl, tags } = useTraderIdentity(trader);
  return <span className={styles.who}>
    <span className={styles.face}>
      <AvatarBall decorative size="sm" name={callsign ?? trader.address} src={avatarUrl} tone={callsign ? buyerTone(callsign) : undefined} />
      <ConceptCorner concepts={tags} />
    </span>
    <span className={styles.name}>{name}</span>
  </span>;
}

function Figure({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function Sides({ totals, hidden, pending, supply }: Readonly<{ totals: Totals | undefined; hidden: boolean; pending: boolean; supply: MarketCapSupply | null | undefined }>) {
  const side = (kind: Totals[number]["kind"]) => totals?.find(total => total.kind === kind);
  const worth = tradeWorth(supply);
  const show = (text: string | null) => hidden ? HIDDEN_AMOUNT : pending ? <SkeletonText>$1,318</SkeletonText> : text ?? "—";
  const sum = (total?: Totals[number]) => !totals ? null : !total ? "$0" : total.usd_value ? readableUsd(total.usd_value) : null;
  const average = (total?: Totals[number]) => {
    const known = averageUsd(total);
    return known && filledAt(known.usd, known.coins, supply);
  };
  const bought = side("trade_buy"), sold = side("trade_sell");
  return <dl className={styles.figures}>
    <Figure label="Bought">{show(sum(bought))}</Figure>
    <Figure label="Sold">{show(sum(sold))}</Figure>
    <Figure label={`Avg buy ${worth}`}>{show(average(bought))}</Figure>
    <Figure label={`Avg sell ${worth}`}>{show(average(sold))}</Figure>
  </dl>;
}

function Identity({ address, callsign, tagged }: Readonly<{ address: string; callsign: string | null; tagged: string | undefined }>) {
  const wallet = useWalletExplorer(address);
  return <div className={styles.identity}>
    {tagged && <span className={styles.tagged}>{tagged}</span>}
    <CopyAddress inline value={address} name={shortAddress(address)} copyLabel="Copy wallet address" />
    {wallet && <TransactionLink href={wallet.url} label={wallet.label} />}
    {callsign && <span className={styles.follow}><PostFollow persistent callsign={callsign} /></span>}
  </div>;
}

/** What they hold now and what they made. Neither is guessed: a part that is not known is left out with its words. */
function Holds({ address, coin, bought }: Readonly<{ address: string; coin: string | null; bought: string | null | undefined }>) {
  const { hidden, pending, page } = useWallet(address);
  const { value, profit, tone } = position(page, coin, bought);
  if (!hidden && !pending && !value) return null;
  return <div className={styles.position}>
    <strong>{hidden ? HIDDEN_AMOUNT : pending ? <SkeletonText>$794</SkeletonText> : value}<small>holds now</small></strong>
    {(hidden || profit) && <b data-tone={tone}><span className="sr-only">Profit </span>{hidden ? HIDDEN_AMOUNT : profit}</b>}
  </div>;
}

function TheirTrades({ rows, name, supply, partial }: Readonly<{ rows: readonly TradeRowFacts[]; name: string; supply: MarketCapSupply | null | undefined; partial: boolean }>) {
  const symbol = rows[0]?.coins.symbol ?? null;
  const columns = useMemo(() => ({ did: false, trader: false, symbol, worth: tradeWorth(supply) }), [symbol, supply]);
  return <TradeColumns value={columns}>
    {rows.length > 0 && <TradeHead />}
    <TradeRows><ol className={tradeListClass} aria-label={`Trades by ${name}`}>
      {rows.map(row => <TradeRow key={row.position} {...row} entering={false} leaving={false} big={false} />)}
    </ol></TradeRows>
    {partial && <p className={styles.note}>Trades on this page only. Blast doesn’t have this coin’s full history.</p>}
  </TradeColumns>;
}

/** Everything about one trader in this coin: what they hold and made, their averages, and their own trades. */
export function TraderBody({ trader }: Readonly<{ trader: OpenTrader }>) {
  const { address } = trader;
  const view = useInspection();
  const coin = view?.coin ?? null, supply = view?.supply;
  const { explorer } = useDevicePrefs();
  const hidden = useHidesOwn()(address);
  const { read, fills, totals } = useHistory(address, coin);
  const { callsign, tagged, onPage } = useTraderIdentity(trader);
  const bought = totals?.find(total => total.kind === "trade_buy");
  const rows = coin ? fills.map(fill => historyFacts(fill, address, supply, explorer)) : onPage;
  const reading = coin !== null && read.isPending;
  useTraderMarks(trader, rows, averageUsd(bought)?.price ?? null);
  return <ChartMarketCapSupply value={supply}><div className={styles.body}>
    <Identity address={address} callsign={callsign} tagged={tagged} />
    <Holds address={address} coin={coin} bought={bought?.usd_value} />
    {coin && <Sides totals={totals} hidden={hidden} pending={reading} supply={supply} />}
    {reading ? <TradeListSkeleton count={4} /> : <TheirTrades rows={rows} name={callsign ?? trader.name} supply={supply} partial={coin === null} />}
    {read.isError && <p className={styles.note} role="alert">Their trades couldn’t load.</p>}
    <HistoryMore label="Loading trades" loading={!reading && read.isFetching} retry={read.isError ? "Try again" : undefined}
      load={read.isError ? () => void (read.data ? read.fetchNextPage() : read.refetch()) : read.hasNextPage ? () => void read.fetchNextPage() : undefined} />
    <KitButtonLink className={styles.profile} href={callsign ? profilePagePath(callsign) : walletPagePath(address)} size="sm" variant="text">See the full profile</KitButtonLink>
  </div></ChartMarketCapSupply>;
}

/** Hands the open trader's buys, sells and average to the chart, and takes them back on the way out. */
function useTraderMarks({ address, name }: OpenTrader, rows: readonly TradeRowFacts[], averageBuyUsd: string | null) {
  const mark = useInspection()?.mark;
  const key = rows.map(row => row.position).join();
  useEffect(() => {
    mark?.({ address, name, averageBuyUsd, fills: rows.map(row => ({
      id: row.position, timestampMs: row.timestampMs, side: row.side, usd: row.usd,
      tokens: row.coins.atoms == null ? null : row.coins.atoms.toString(),
    })) });
    // The positions say when the trades changed; the rows are new objects on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark, address, name, averageBuyUsd, key]);
  useEffect(() => () => mark?.(null), [mark]);
}

/** The trader in the trade box's place. One way back at the top; Esc does the same. */
export function TraderSidePanel({ trader }: Readonly<{ trader: OpenTrader }>) {
  const close = useInspection()?.closeTrader;
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      // A menu, tip or window above the page answers its own Esc first.
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=dialog][data-open], [role=menu][data-open]")) close?.();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);
  return <section aria-label={`Trader ${trader.name}`} className={styles.panel}>
    <BackButton ref={back} label="Back to trade" aria-label="Back to trade" className={styles.back} onClick={close} />
    <TraderName trader={trader} />
    <TraderBody trader={trader} />
  </section>;
}
