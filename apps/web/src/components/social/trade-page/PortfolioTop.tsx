"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";

import { shortAddress } from "@blast/core/web/format.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { AlertCircleIcon, CheckIcon, InfoIcon, ShareIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { deltaDir, Delta, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { sparkPaths } from "#web/components/blast-ui/kit/sparkline-data.ts";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import { OUTDATED } from "#web/components/blast-ui/portfolio.ts";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { pastLimitOrders } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderList, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useTapeNames } from "../buy-alerts/tape-names.ts";
import { portfolioHistoryQuery } from "../queries.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { type Alert, amountText, type BoardItem, leftText, sumOf } from "./board-model.ts";
import type { LiveTrade } from "./live-trades.ts";
import { type Span, SPAN_NAMES, SPANS, spanValues } from "./portfolio-line.ts";
import styles from "./portfolio-top.module.css";
import { keepSeen, lastSeen, soldBetween } from "./sold-away.ts";
import { moneyText, sumText } from "./trade-money.ts";
import type { TradePortfolio } from "./TradeWallet.tsx";
import type { Board } from "./use-board.ts";
import { usePressed } from "./use-pressed.ts";
import { everything, insideOf, isMissing } from "./wallet-total.ts";

type TopProps = Readonly<{
  portfolio: TradePortfolio;
  board: Board;
  switching: boolean;
  phone: boolean;
  alerts: readonly Alert[];
  live: LiveTrade | null;
  /** The wallet has coins whose trades can come in: their line keeps its place. */
  follows: boolean;
  now: number;
  onPick: (item: BoardItem) => void;
  onCoin: (coinType: string) => void;
  onWallet: (tab: "deposit" | "withdraw") => void;
  onSwap: () => void;
  /** An order is with the wallet: nothing else starts. */
  held: boolean;
  /** Null when there is no card to share. */
  onShare: (() => void) | null;
}>;

/** What everything is worth, and how today went. The percent is of the total beside it. */
function Total({ portfolio, board, switching, onShare, empty }: Pick<TopProps, "portfolio" | "board" | "switching" | "onShare"> & Readonly<{ empty: boolean }>) {
  const { state, hidden, retryHoldings } = portfolio;
  if (switching || state.status === "loading" || (board.ending && !board.items.length)) return <TotalWaits />;
  const { value, hasUnpricedAssets, outdated } = headerWallet(state, hidden);
  if (value === null) return <p className={styles.unread}>Your wallet couldn’t load <RetryButton retry={retryHoldings} /></p>;
  const inOrders = insideOf(board);
  const { total, move, pct } = everything(state, inOrders?.usd ?? 0);
  const more = !empty && (hasUnpricedAssets || isMissing(board));
  return <>
    <div className={styles.worth}>
      <p className={clsx("num", styles.total)}><span>{hidden ? value : `${total}${more ? "+" : ""}`}</span></p>
      {empty ? null : <ShareResults onShare={onShare} />}
    </div>
    {hidden ? null : <SinceYesterday move={move} old={outdated || inOrders?.old} pct={pct} />}
  </>;
}

/** How today went, or that the total is of an earlier read. */
const SinceYesterday = ({ old, ...today }: Pick<ReturnType<typeof everything>, "move" | "pct"> & Readonly<{ old?: boolean }>) => old
  ? <p className={clsx("k-delta", styles.old)} data-dir="flat"><AlertCircleIcon />{OUTDATED}</p> : <Today {...today} />;

const TotalWaits = () => <><p className={styles.total}><SkeletonText>$00,000</SkeletonText></p><p className={styles.today}><SkeletonText>+$000 today</SkeletonText></p></>;

const ShareResults = ({ onShare }: Pick<TopProps, "onShare">) => onShare
  ? <IconButton aria-haspopup="dialog" aria-label="Share your results" onClick={onShare} size="lg" title="Share your results" tone="raised"><ShareIcon size={20} /></IconButton> : null;

function Today({ move, pct }: Pick<ReturnType<typeof everything>, "move" | "pct">) {
  if (!move) return null;
  const moved = `${move}${pct === null ? "" : ` (${formatPercentChange(Math.abs(pct)).replace(/^\+/, "")})`}`;
  return <p className={styles.today}><Delta dir={deltaDir(pct ?? 0)} label={`${moved} today`} num text={moved} /> today</p>;
}

const NOT_YET: Readonly<Record<Span, string>> = { "1w": "1W needs a week of saved days", "1m": "1M needs a month of saved days", all: "All needs two saved days" };

/** The money over time, one saved value a day. Nothing at all until two days are saved. */
function OverTime({ phone }: Pick<TopProps, "phone">) {
  const { getAccessToken, signedIn } = useSocialViewer();
  const { data } = useQuery({ ...portfolioHistoryQuery(getAccessToken ?? (async () => null)), enabled: signedIn }, useAppQueryClient());
  const [wanted, setWanted] = useState<Span>("1m");
  const points = data?.points ?? [];
  const spans = SPANS.map((span) => ({ span, values: spanValues(points, span) }));
  const shown = spans.find(({ span, values }) => span === wanted && values) ?? spans.findLast(({ values }) => values);
  if (!shown?.values) return null;
  const { line, area } = sparkPaths(shown.values);
  return <div className={styles.time}>
    <svg aria-hidden="true" className={styles.line} preserveAspectRatio="none" viewBox="0 0 100 30"><path d={area} /><path d={line} /></svg>
    <div className={styles.spans}>
      <Seg aria-label="How far back" fit={!phone} items={spans.map(({ span, values }) => ({ value: span, label: SPAN_NAMES[span], disabled: !values, title: values ? undefined : NOT_YET[span] }))} onValueChange={setWanted} value={shown.span} />
      <KitPopover>
        <KitPopoverTrigger render={<IconButton aria-label="About this line" size="sm" tone="muted"><InfoIcon size={16} /></IconButton>} />
        <KitPopoverNote side="bottom">All your wallets and presales, saved once a day. Money in open orders is not in it.</KitPopoverNote>
      </KitPopover>
    </div>
  </div>;
}

/** The one line of what others trade in your coins right now. */
function LiveLine({ live, board, now, onCoin }: Pick<TopProps, "live" | "board" | "now" | "onCoin">) {
  const names = useTapeNames();
  const press = usePressed(() => { if (live) onCoin(live.coinType); });
  if (!live) return null;
  const { symbol, icon, iconPending, type } = board.coinOf(live.coinType);
  const who = (live.trader && names.people.get(live.trader)?.callsign) || (live.trader ? shortAddress(live.trader, 4, 4) : "A trader");
  const ago = now - live.at < 60_000 ? "now" : leftText(now - live.at);
  return <BoardAction className={styles.live} {...press} surface="plain">
    <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, iconPending, symbol }} size={22} />
    <span className={styles.said} key={live.id}><span className={styles.who}>{who}</span> <b data-side={live.side}>{live.side === "buy" ? "bought" : "sold"}</b> <b className="num">{moneyText(live.usd, false)}</b> <span className={styles.who}>{symbol}</span></span>
    <small className="num">{ago}</small>
  </BoardAction>;
}

type NewsProps = Pick<TopProps, "board" | "onCoin"> & Readonly<{ address: string; hidden: boolean }>;

/** A limit that sold while the trader was away. It goes with the press, or with the visit. */
function SoldAway({ address, board, hidden, onCoin }: NewsProps) {
  const [visit] = useState(() => ({ since: lastSeen(address), opened: Date.now() }));
  const [gone, setGone] = useState(false);
  const { data } = useQuery({ queryKey: ["order-history", address, "limit"], queryFn: ({ signal }) => pastLimitOrders(address, signal), staleTime: 15_000, retry: false, enabled: visit.since !== null }, useAppQueryClient());
  useEffect(() => {
    const leave = () => keepSeen(address, Date.now());
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [address]);
  const sold = soldBetween(orderList([], data ?? [], false), visit.since, visit.opened);
  const [first] = sold;
  if (!first || gone) return null;
  return <li><KitButton data-alert="done" icon={<CheckIcon />} onClick={() => { setGone(true); onCoin(first.asset); }} start>{soldText(sold, board, hidden)}</KitButton></li>;
}

/** "CEDAR limit sold for 480 USDC", or how many did. */
function soldText(sold: readonly Order[], board: Board, hidden: boolean): string {
  const [first] = sold;
  if (sold.length > 1) return `${sold.length} limits sold while you were away`;
  const { quote } = board.orderUnits(first!);
  const got = quote && !hidden ? ` for ${amountText(Number(first!.received) / 10 ** quote.decimals, quote)}` : "";
  return `${board.coinOf(first!.asset).symbol} limit sold${got}`;
}

/** What needs the trader: the most pressing, each one press from its order, and what happened since the last visit. */
function News({ alerts, phone, onPick, address, ...props }: Pick<TopProps, "alerts" | "phone" | "onPick"> & Omit<NewsProps, "address"> & Readonly<{ address: string | undefined }>) {
  return <ul aria-label="Needs you" className={styles.news}>
    {alerts.slice(0, phone ? 1 : 2).map(({ item, tone, text }) => {
      const { symbol, icon, type } = props.board.coinOf(item.coinType);
      return <li key={item.id}><KitButton data-alert={tone} icon={tone === "warn" ? <AlertCircleIcon /> : <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, symbol }} size={16} />} onClick={() => onPick(item)} start>{symbol} {text}</KitButton></li>;
    })}
    {address ? <SoldAway {...props} address={address} key={address} /> : null}
  </ul>;
}

/** Without any coin there is no line: only what waits in the orders, by kind. */
function InOrders({ board, hidden }: Readonly<{ board: Board; hidden: boolean }>) {
  const sumOfKind = (kind: "limit" | "dca") => sumText(sumOf(board.items.filter((item) => item.kind === kind).map(board.addsOf)), hidden);
  const kinds = [["limit", "in limits"], ["dca", "in DCAs"]] as const;
  return <p className={clsx("num", styles.kinds)}>{kinds.filter(([kind]) => board.items.some((item) => item.kind === kind)).map(([kind, words]) => <span key={kind}><b>{sumOfKind(kind)}</b> {words}</span>)}</p>;
}

/** A wallet with nothing in it: how it starts. */
export function EmptyWallet({ onDeposit, children }: Readonly<{ onDeposit: () => void; /** Limits this browser may not see yet. */ children: ReactNode }>) {
  return <section aria-label="Your portfolio" className={clsx("k-card m", styles.empty)}>
    <h2>Your coins show up here</h2>
    <div className={styles.starts}><KitButton onClick={onDeposit} size="xl" variant="primary">Deposit</KitButton><KitButtonLink href={HOME_PATH} size="xl">Find a coin</KitButtonLink></div>
    {children}
  </section>;
}

/** The head of the Portfolio page: what everything is worth, how it went, the ways to move money, and what is going on. */
export function PortfolioTop({ empty, address, ...props }: TopProps & Readonly<{ /** The wallet has nothing. */ empty: boolean; address: string | undefined }>): ReactNode {
  const { board, portfolio: { hidden }, phone, alerts, follows, held, onSwap, onWallet } = props;
  const ordersOnly = board.items.length > 0 && board.items.every(({ order }) => order !== null) && !board.coinsPending && !board.coinsFailed;
  return <section aria-label="Your wallet" className={styles.top}>
    {phone && follows ? <div className={styles.strip}><LiveLine {...props} /></div> : null}
    <div className={styles.figures}><Total {...props} empty={empty} />{ordersOnly ? <InOrders board={board} hidden={hidden} /> : null}</div>
    {empty || phone ? null : <div className={styles.actions}>
      <KitButton disabled={held} onClick={onSwap} variant="primary">Swap</KitButton>
      <KitButton onClick={() => onWallet("deposit")}>Deposit</KitButton>
      <KitButton onClick={() => onWallet("withdraw")}>Withdraw</KitButton>
    </div>}
    {empty || ordersOnly || props.switching ? null : <OverTime phone={phone} />}
    {empty ? null : <div className={styles.going}>
      <News {...props} address={address} alerts={alerts} hidden={hidden} />
      {!phone && follows ? <LiveLine {...props} /> : null}
    </div>}
  </section>;
}
