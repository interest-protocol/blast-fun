"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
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
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { tradeWorth } from "./trade-worth.ts";
import { TradeColumns } from "./trade-columns.ts";
import rowStyles from "./TradeRow.module.css";
import { TradeHead, TradeListSkeleton, TradeRow, TradeRows, type TradeRowFacts } from "./TradeRow.tsx";
import { useInspection, type OpenTrader } from "./trade-view.ts";
import { averageUsd, averageWorth, fillFacts, holdingOf, sideUsd, useWalletFills, useWalletPage, type Totals } from "./wallet-in-coin.ts";
import styles from "./TraderPanel.module.css";

function useTraderIdentity({ address, name }: OpenTrader) {
  const { page } = useWalletPage(address);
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
  const bought = side("trade_buy"), sold = side("trade_sell");
  return <dl className={styles.figures}>
    <Figure label="Bought">{show(sideUsd(totals, bought))}</Figure>
    <Figure label="Sold">{show(sideUsd(totals, sold))}</Figure>
    <Figure label={`Avg buy ${worth}`}>{show(averageWorth(bought, supply))}</Figure>
    <Figure label={`Avg sell ${worth}`}>{show(averageWorth(sold, supply))}</Figure>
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

/** What they hold now and what they made. Neither is guessed: a holding that is not known is a dash, and a profit is left out. */
function Holds({ address, coin, bought }: Readonly<{ address: string; coin: string | null; bought: string | null | undefined }>) {
  const { hidden, pending, page } = useWalletPage(address);
  const { value, profit, tone } = holdingOf(page, coin, bought);
  if (!coin) return null;
  return <div className={styles.position}>
    <strong>{hidden ? HIDDEN_AMOUNT : pending ? <SkeletonText>$794</SkeletonText> : value ?? "—"}<small>holds now</small></strong>
    {(hidden || profit) && <b data-tone={tone}><span className="sr-only">Profit </span>{hidden ? HIDDEN_AMOUNT : profit}</b>}
  </div>;
}

/** One wallet's trades, without its name on every row. */
export function WalletTradeRows({ rows, label, supply, partial = false }: Readonly<{ rows: readonly TradeRowFacts[]; label: string; supply: MarketCapSupply | null | undefined; partial?: boolean }>) {
  const symbol = rows[0]?.coins.symbol ?? null;
  const columns = useMemo(() => ({ did: false, trader: false, symbol, worth: tradeWorth(supply) }), [symbol, supply]);
  return <TradeColumns value={columns}>
    {rows.length > 0 && <TradeHead />}
    <TradeRows><ol className={rowStyles.list} aria-label={label}>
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
  const { read, fills, totals } = useWalletFills(address, coin);
  const { callsign, tagged, onPage } = useTraderIdentity(trader);
  const bought = totals?.find(total => total.kind === "trade_buy");
  const rows = coin ? fills.map(fill => fillFacts(fill, address, supply, explorer)) : onPage;
  const reading = coin !== null && read.isPending;
  const { refetch } = useWalletPage(address);
  const retry = () => { if (read.data) return void read.fetchNextPage(); void read.refetch(); if (!hidden) void refetch(); };
  useTraderMarks(trader, rows, averageUsd(bought)?.price ?? null);
  return <ChartMarketCapSupply value={supply}><div className={styles.body}>
    <Identity address={address} callsign={callsign} tagged={tagged} />
    <Holds address={address} coin={coin} bought={bought?.usd_value} />
    {coin && <Sides totals={totals} hidden={hidden} pending={reading} supply={supply} />}
    {reading ? <TradeListSkeleton count={4} /> : <WalletTradeRows rows={rows} label={`Trades by ${callsign ?? trader.name}`} supply={supply} partial={coin === null} />}
    {read.isError && <p className={styles.note} role="alert">Their trades couldn’t load.</p>}
    <HistoryMore label="Loading trades" loading={!reading && read.isFetching} retry={read.isError ? "Try again" : undefined}
      load={read.isError ? retry : read.hasNextPage ? () => void read.fetchNextPage() : undefined} />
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
