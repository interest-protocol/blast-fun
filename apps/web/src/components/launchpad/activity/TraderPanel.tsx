"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { shortAddress } from "@blast/core/lib/format.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { tagSentence } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";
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
import { useHidesOwn, useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { useThesisFeed } from "#web/components/social/theses/use-theses.ts";
import { PostFollow } from "#web/components/social/post/PostFollow.tsx";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { tradeWorth } from "./trade-worth.ts";
import { TradeColumns } from "./trade-columns.ts";
import rowStyles from "./TradeRow.module.css";
import { TradeHead, TradeListSkeleton, TradeRow, TradeRows, type TradeRowFacts } from "./TradeRow.tsx";
import { useInspection, type OpenTrader } from "./trade-view.ts";
import { useLaunchNames, useNamesNow, useTradeNames } from "./trader-names.ts";
import { averageUsd, averageWorth, fillFacts, holdingOf, sideUsd, useLiveCap, useWalletInCoin, useWalletName, type Totals, type WalletInCoin } from "./wallet-in-coin.ts";
import { whoShows } from "./who-shows.ts";
import styles from "./TraderPanel.module.css";

const NO_ROWS: readonly TradeRowFacts[] = [];

/**
 * Who the panel is about, and what it may tell under their name. A wallet opened by its address keeps it, whoever has it
 * now: some of its trades may be from before. Under a name `tells` says how much:
 * - `all`: they had the wallet all along and show their portfolio, or it is the viewer's own.
 * - `since`: they show their portfolio, but only the trades the server names are theirs.
 * - `page`: they keep what they hold to themselves, or whose the wallet is could not be asked, so only their trades on this page.
 */
type Tells = "all" | "since" | "page";
const tellsOf = (shares: boolean, allAlong: boolean): Tells => shares ? allAlong ? "all" : "since" : "page";

/**
 * The name a wallet was opened under, if any; `lost` once the server gives the wallet another or none, cannot be asked, or
 * has not said for too long. One opened by its address is asked about too: as in a row, it tells no more than its trades
 * until the server has answered. The viewer's own is not asked about.
 */
function useGivenName({ address, name }: OpenTrader) {
  const mine = useOwnAmounts().owns(address), given = isSocialCallsign(name) ? name : null, named = given !== null && !mine;
  const today = useNamesNow(mine ? [] : [address]), who = today.whoOf(address), lost = named && !today.pending && who?.callsign !== given;
  return { callsign: lost ? null : given, lost, asks: named && !lost, pending: today.pending, shares: !!who && whoShows(who).figures, /** Nobody can say whose it is: the read of that. */ unsaid: !mine && !today.pending && who === undefined ? today : null };
}

/** The name the wallet was opened under, if any, and what may be told under it. Once the wallet is no longer theirs, the panel is about its address. */
function useOpenName({ address, name }: OpenTrader) {
  const { callsign, lost, asks, pending, shares, unsaid } = useGivenName({ address, name });
  const now = useWalletName(address), launch = useLaunchNames(asks ? [address] : []), first = launch.nameOf(address), allAlong = first?.callsign === callsign ? first : null;
  return { name: lost ? shortAddress(address) : name, callsign, asks, allAlong, tells: asks ? tellsOf(shares && now.callsign === callsign, allAlong !== null) : unsaid ? "page" : "all", asking: pending || (asks && (now.pending || launch.pending)),
    /** Whether they show their portfolio is not known: the read of it. */ unread: asks && now.failed ? now : unsaid } as const;
}

function useTraderIdentity(trader: OpenTrader) {
  const loaded = useInspection()?.loaded;
  const own = loaded?.address === trader.address ? loaded : null, rows = own?.rows ?? NO_ROWS;
  const hidden = useHidesOwn()(trader.address), tags = own?.tags ?? [];
  const { allAlong, ...open } = useOpenName(trader), { callsign, asks } = open;
  // What the list drew beside its rows may be from before a name was taken back.
  const names = useTradeNames(asks ? rows : NO_ROWS);
  // Under a name each carries its answer, so a trade opened from here tells no more than it does in Trades.
  const onPage = asks ? rows.map(row => ({ ...row, profile: names.nameOf(row) })).filter(({ profile }) => profile?.callsign === callsign)
    // Opened as an address it is about the address, whoever has it, unless nobody could say who that is.
    : rows.map(row => ({ ...row, profile: open.tells === "all" && !open.asking ? null : undefined }));
  const face = allAlong ?? (asks ? onPage : rows).find(row => row.profile)?.profile;
  // Why they carry a tag may say what they held, or be from before the wallet was theirs.
  const earned = !hidden && open.tells === "all" && !open.asking;
  return { ...open, avatarUrl: (callsign && face?.avatarUrl) || null, tags, tagged: earned ? own?.tagged : tagSentence(tags), onPage, names };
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

/** What they hold now and what they made. Neither is guessed, nor told while it is not known whose it is: a holding that is not known is a dash, and a profit is left out. So is one that `since` they had the wallet cannot tell apart. */
function Holds({ coin, since, wallet: { hidden, pending, page, trades } }: Readonly<{ coin: string; since: boolean; wallet: WalletInCoin }>) {
  const { value, exact, profit: made, tone } = holdingOf(page, coin, trades, useLiveCap(coin)), profit = since ? null : made;
  return <div className={styles.position}>
    <strong>{hidden ? HIDDEN_AMOUNT : pending ? <SkeletonText>$794</SkeletonText> : exact ? <CopyValue label="balance" value={exact}>{value ?? exact}</CopyValue> : value ?? "—"}<small>holds now</small></strong>
    {(hidden ? !since : !pending && profit) && <b data-tone={tone}><span className="sr-only">Profit </span>{hidden ? HIDDEN_AMOUNT : profit}</b>}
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
  since: "Only their trades since they shared this wallet.",
};

/** `read`: the coin whose history is shown here. `kept`: the coin whose history Blast has, shown or not. */
const missing = (read: string | null, kept: string | null | undefined, tells: Tells): keyof typeof PARTIAL | null => read ? tells === "since" ? "since" : null : kept ? "private" : "loaded";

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

const NO_OLDER: WalletInCoin["older"] = { pending: false, failed: false, load: undefined };

type HistoryEnd = Pick<WalletInCoin, "pending" | "tradesFailed" | "delayed" | "older"> & Readonly<{ refresh: () => void }>;

/** The rest of one wallet's trades, and what to do where they, or a refresh of all this, did not load. */
export function WalletTradesEnd({ wallet: { pending, tradesFailed, delayed, older, refresh }, whose }: Readonly<{ wallet: HistoryEnd; whose: "Your" | "Their" }>) {
  if (pending) return null;
  if (tradesFailed) return <><p className={styles.note} role="alert">{whose} trades couldn’t load.</p><HistoryMore load={refresh} label="Loading trades" retry="Try again" /></>;
  return <>
    {delayed && <p className={styles.note} role="status">Delayed. Showing the last update. <KitButton variant="text" size="xs" onClick={refresh}>Retry</KitButton></p>}
    {older.failed && <p className={styles.note} role="alert">Older trades couldn’t load.</p>}
    <HistoryMore label="Loading trades" loading={older.pending} retry={older.failed ? "Try again" : undefined} load={older.load} />
  </>;
}

/** What a trader holds of the coin, what they say about it, and what they bought and sold. */
function Position({ coin, since, callsign, wallet, supply }: Readonly<{ coin: string; since: boolean; callsign: string | null; wallet: ReturnType<typeof useWalletInCoin>; supply: MarketCapSupply | null | undefined }>) {
  return <>
    <Holds coin={coin} since={since} wallet={wallet} />
    {callsign && <Thesis callsign={callsign} coin={coin} />}
    {!since && <Sides totals={wallet.trades?.totals} hidden={wallet.hidden} pending={wallet.pending} supply={supply} />}
  </>;
}

/** The wallet's trades that were made under the open name, and whether they go on: older ones than one that wasn't are not theirs either. `asks`: it is open under one that is not the viewer's. */
function useHistory({ trades }: WalletInCoin, address: string, callsign: string | null, asks: boolean) {
  const supply = useInspection()?.supply, { explorer } = useDevicePrefs();
  const history = trades?.fills.map(fill => fillFacts(fill, address, supply, explorer)) ?? NO_ROWS, [newest] = history;
  const { nameOf, pending, failed, retry } = useTradeNames(asks ? history : NO_ROWS), last = history.at(-1);
  if (!asks) return { rows: history, pending: false, goesOn: true, unsaid: false, failed: false, retry };
  return { failed, retry, /** The figures count a trade that nobody has said is theirs. */ unsaid: !!newest && nameOf(newest)?.callsign !== callsign, rows: history.filter(row => nameOf(row)?.callsign === callsign), pending, goesOn: !!last && nameOf(last)?.callsign === callsign };
}

/** The names did not load, so none of the trades is told. */
const UNNAMED = { pending: false, tradesFailed: true, delayed: false, older: NO_OLDER } as const;

/** What the page has stands, and the rest waits for a press. */
const UNREAD = { pending: false, tradesFailed: false, delayed: false } as const;

/** The end of a history as it stands under the open name: nothing older once that ends, and what to press where the names did not load. */
const ended = (wallet: WalletInCoin, { goesOn, failed, retry }: Pick<ReturnType<typeof useHistory>, "goesOn" | "failed" | "retry">): HistoryEnd => ({
  ...wallet, ...(!goesOn && { older: NO_OLDER }), ...(failed && { ...UNNAMED, refresh: retry }),
});

/** The trades the panel tells: the wallet's own history where that may be told, else what the page has of it. */
function useToldTrades(trader: OpenTrader) {
  const view = useInspection();
  const identity = useTraderIdentity(trader), { callsign, asks, onPage, tells, asking, unread, names } = identity;
  const coin = tells === "page" ? null : view?.coin ?? null, since = tells === "since";
  const wallet = useWalletInCoin(trader.address, coin);
  const history = useHistory(wallet, trader.address, callsign, asks);
  const { rows, pending, failed } = coin ? history : { ...names, rows: onPage };
  return {
    ...identity, coin, since, wallet, history, rows, unsaid: history.unsaid, supply: view?.supply, partial: unread ? null : missing(coin, view?.coin, tells),
    /** Only the page's trades were to be told, and whose they are did not load. */ unnamed: !coin && failed,
    reading: asking || (coin !== null && wallet.pending) || (pending && !rows.length),
  };
}

/** The trades told, or that nobody could say whose they are, with what to press for the rest. */
function ToldTrades({ told: { name, names, coin, wallet, history, unread, rows, supply, partial, unnamed, reading } }: Readonly<{ told: ReturnType<typeof useToldTrades> }>) {
  if (reading) return <><TradeListSkeleton count={4} />{coin && <WalletTradesEnd wallet={ended(wallet, history)} whose="Their" />}</>;
  if (unnamed) return <WalletTradesEnd wallet={{ ...UNNAMED, refresh: () => { names.retry(); unread?.retry(); } }} whose="Their" />;
  return <>
    <WalletTradeRows rows={rows} label={`Trades by ${name}`} supply={supply} partial={partial} />
    {coin && <WalletTradesEnd wallet={ended(wallet, history)} whose="Their" />}
    {unread && <WalletTradesEnd wallet={{ ...UNREAD, older: { pending: false, failed: true, load: unread.retry }, refresh: unread.retry }} whose="Their" />}
  </>;
}

/** Everything about one trader in this coin: what they hold and made, their averages, and their own trades. */
export function TraderBody({ trader }: Readonly<{ trader: OpenTrader }>) {
  const { address } = trader;
  const told = useToldTrades(trader), { name, callsign, tagged, coin, since, wallet, history, unsaid, rows, supply, reading, asking } = told;
  const bought = since || unsaid || asking ? undefined : wallet.trades?.totals?.find(total => total.kind === "trade_buy");
  useTraderMarks(address, name, asking ? NO_ROWS : rows, averageUsd(bought)?.price ?? null, wallet.hidden);
  return <ChartMarketCapSupply value={supply}><div className={styles.body}>
    <Identity address={address} callsign={callsign} tagged={tagged} />
    {coin && !(unsaid && history.failed) && <Position coin={coin} since={since} callsign={callsign} wallet={{ ...wallet, pending: reading || unsaid }} supply={supply} />}
    <ToldTrades told={told} />
    <KitButtonLink className={styles.profile} href={callsign ? profilePagePath(callsign) : walletPagePath(address)} size="sm" variant="text">See the full profile</KitButtonLink>
  </div></ChartMarketCapSupply>;
}

/** Hands the open trader's buys, sells and average to the chart, and takes them back on the way out. `hidden`: when they traded is all the chart is told. */
function useTraderMarks(address: string, name: string, rows: readonly TradeRowFacts[], average: string | null, hidden: boolean) {
  const averageBuyUsd = hidden ? null : average;
  const mark = useInspection()?.mark;
  const key = rows.map(row => row.position).join();
  useEffect(() => {
    mark?.({ address, name, averageBuyUsd, fills: rows.map(row => ({
      id: row.position, timestampMs: row.timestampMs, side: row.side, usd: hidden ? null : row.usd,
      tokens: hidden || row.coins.atoms == null ? null : row.coins.atoms.toString(),
    })) });
    // The positions say when the trades changed; the rows are new objects on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark, address, name, averageBuyUsd, hidden, key]);
  useEffect(() => () => mark?.(null), [mark]);
}

/** The trader in the trade box's place. One way back at the top; Esc does the same. */
export function TraderSidePanel({ trader }: Readonly<{ trader: OpenTrader }>) {
  const close = useInspection()?.closeTrader;
  const back = useRef<HTMLButtonElement>(null), { name } = useTraderIdentity(trader);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      // A menu, tip or window above the page answers its own Esc first.
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=dialog][data-open], [role=menu][data-open]")) close?.();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);
  return <section aria-label={`Trader ${name}`} className={styles.panel}>
    <BackButton ref={back} label="Back to trade" aria-label="Back to trade" className={styles.back} onClick={close} />
    <TraderName trader={trader} />
    <TraderBody trader={trader} />
  </section>;
}
