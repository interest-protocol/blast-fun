"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { ConceptCorner } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { BackButton } from "#web/components/blast-ui/PageBack.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { useThesisFeed } from "#web/components/social/theses/use-theses.ts";
import { PostFollow } from "#web/components/social/post/PostFollow.tsx";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { tradeWorth } from "./trade-worth.ts";
import { TradeColumns } from "./trade-columns.ts";
import rowStyles from "./TradeRow.module.css";
import { TradeHead, TradeListSkeleton, TradeRow, TradeRows, type TradeRowFacts } from "./TradeRow.tsx";
import { useInspection, type OpenTrader } from "./trade-view.ts";
import { averageUsd, averageWorth, fillFacts, holdingOf, sideUsd, useWalletInCoin, useWalletName, type Totals, type WalletInCoin } from "./wallet-in-coin.ts";
import styles from "./TraderPanel.module.css";

/**
 * Who the panel is about. The wallet's own page names only people who show their portfolio. A trade can name more people
 * than that: whoever was opened by such a name keeps it, and `trading` says so, for then nothing here may say what the
 * wallet holds. A wallet opened without a name never gets one from its trades.
 */
function useTraderIdentity({ address, name }: OpenTrader) {
  const { callsign: shown, pending } = useWalletName(address);
  const loaded = useInspection()?.loaded;
  const mine = useOwnAmounts().owns(address);
  const own = loaded?.address === address ? loaded : null, rows = own?.rows ?? [];
  const pressed = isSocialCallsign(name) ? name : null;
  const callsign = shown ?? pressed;
  const trading = pressed !== null && !mine && shown !== pressed;
  const named = rows.filter(row => row.profile?.callsign === callsign);
  return {
    callsign, name: shown ?? name, avatarUrl: (callsign && named[0]?.profile?.avatarUrl) || null, trading, asking: trading && pending,
    tags: own?.tags ?? [], tagged: own?.tagged, onPage: trading ? named : rows,
  };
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
function Holds({ coin, wallet: { hidden, pending, page, trades } }: Readonly<{ coin: string; wallet: WalletInCoin }>) {
  const { value, exact, profit, tone } = holdingOf(page, coin, trades);
  return <div className={styles.position}>
    <strong>{hidden ? HIDDEN_AMOUNT : pending ? <SkeletonText>$794</SkeletonText> : exact ? <CopyValue label="balance" value={exact}>{value ?? exact}</CopyValue> : value ?? "—"}<small>holds now</small></strong>
    {(hidden || profit) && <b data-tone={tone}><span className="sr-only">Profit </span>{hidden ? HIDDEN_AMOUNT : profit}</b>}
  </div>;
}

/** What they wrote about this coin, read with its Theses tab. */
function Thesis({ callsign, coin }: Readonly<{ callsign: string; coin: string }>) {
  const card = useThesisFeed("new", { coin }).theses?.find(card => card.author.callsign === callsign);
  return card ? <blockquote className={styles.thesis} aria-label="Their thesis">{card.text}</blockquote> : null;
}

/** Why a list holds only some of a wallet's trades. */
const PARTIAL = {
  loaded: "Trades on this page only. Blast doesn’t have this coin’s full history.",
  none: "None on this page. Blast doesn’t have this coin’s full history.",
  private: "They don’t show their portfolio, so these are only their trades on this page.",
};

/** `read`: the coin whose whole history is shown here. `kept`: the coin whose history Blast has, shown or not. */
const missing = (read: string | null, kept: string | null | undefined) => read ? null : kept ? "private" : "loaded";

/** One wallet's trades, without its name on every row. */
export function WalletTradeRows({ rows, label, supply, partial = null }: Readonly<{ rows: readonly TradeRowFacts[]; label: string; supply: MarketCapSupply | null | undefined; partial?: keyof typeof PARTIAL | null }>) {
  const symbol = rows[0]?.coins.symbol ?? null;
  const columns = useMemo(() => ({ did: false, trader: false, symbol, worth: tradeWorth(supply) }), [symbol, supply]);
  return <TradeColumns value={columns}>
    {rows.length > 0 && <TradeHead />}
    <TradeRows><ol className={rowStyles.list} aria-label={label}>
      {rows.map(row => <TradeRow key={row.position} {...row} entering={false} leaving={false} big={false} />)}
    </ol></TradeRows>
    {partial && <p className={styles.note}>{PARTIAL[partial]}</p>}
  </TradeColumns>;
}

/** The rest of one wallet's trades, and what to do where they, or a refresh of all this, did not load. */
export function WalletTradesEnd({ wallet: { pending, tradesFailed, delayed, older, refresh }, whose }: Readonly<{ wallet: WalletInCoin; whose: "Your" | "Their" }>) {
  if (pending) return null;
  if (tradesFailed) return <><p className={styles.note} role="alert">{whose} trades couldn’t load.</p><HistoryMore load={refresh} label="Loading trades" retry="Try again" /></>;
  return <>
    {delayed && <p className={styles.note} role="status">Delayed. Showing the last update. <KitButton variant="text" size="xs" onClick={refresh}>Retry</KitButton></p>}
    {older.failed && <p className={styles.note} role="alert">Older trades couldn’t load.</p>}
    <HistoryMore label="Loading trades" loading={older.pending} retry={older.failed ? "Try again" : undefined} load={older.load} />
  </>;
}

/** What a trader holds of the coin, what they say about it, and what they bought and sold. */
function Position({ coin, callsign, wallet, pending, supply }: Readonly<{ coin: string; callsign: string | null | undefined; wallet: ReturnType<typeof useWalletInCoin>; pending: boolean; supply: MarketCapSupply | null | undefined }>) {
  return <>
    <Holds coin={coin} wallet={wallet} />
    {callsign && <Thesis callsign={callsign} coin={coin} />}
    <Sides totals={wallet.trades?.totals} hidden={wallet.hidden} pending={pending} supply={supply} />
  </>;
}

/** Everything about one trader in this coin: what they hold and made, their averages, and their own trades. */
export function TraderBody({ trader }: Readonly<{ trader: OpenTrader }>) {
  const { address } = trader;
  const view = useInspection();
  const supply = view?.supply;
  const { explorer } = useDevicePrefs();
  const { callsign, tagged, onPage, trading, asking } = useTraderIdentity(trader);
  // Somebody named only by their trades: no more of the wallet's history is told under that name than the page's own list tells.
  const coin = trading ? null : view?.coin ?? null;
  const wallet = useWalletInCoin(address, coin), { trades } = wallet;
  const bought = trades?.totals?.find(total => total.kind === "trade_buy");
  const rows = coin ? trades?.fills.map(fill => fillFacts(fill, address, supply, explorer)) ?? [] : onPage;
  const reading = asking || (coin !== null && wallet.pending);
  useTraderMarks(trader, rows, averageUsd(bought)?.price ?? null);
  return <ChartMarketCapSupply value={supply}><div className={styles.body}>
    <Identity address={address} callsign={callsign} tagged={tagged} />
    {coin && <Position coin={coin} callsign={callsign} wallet={wallet} pending={reading} supply={supply} />}
    {reading ? <TradeListSkeleton count={4} /> : <WalletTradeRows rows={rows} label={`Trades by ${callsign ?? trader.name}`} supply={supply} partial={missing(coin, view?.coin)} />}
    {coin && <WalletTradesEnd wallet={wallet} whose="Their" />}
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
